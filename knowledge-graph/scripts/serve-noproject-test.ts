#!/usr/bin/env npx tsx
/**
 * serve-noproject-test: team-readiness spec 8.3 Part G (sub-project 5, ruling TR-8). `kg serve` started in a folder
 * with no KG project answers initialize (one line of instructions) and tools/list (zero tools), does not exit, writes
 * nothing, and exits 0 when the client closes stdin (G1). The folder named is the discovery start folder:
 * CLAUDE_PROJECT_DIR when set (G2). `kg setup` prints the `claude mcp add --scope user` command, not an .mcp.json
 * snippet (G3).
 * Needs `npm run build`. HOME and KG_SESSIONS_DIR are temp folders; no daemon, no Ollama, no claude.
 * Run: npx tsx scripts/serve-noproject-test.ts [G1|G2|G3]   (no argument = all)
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import { endInput } from './fixtures/child-input.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli.js');
const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'kg-tr5-serve-')));   // realpath: the server prints real paths
const HOME = join(BASE, 'home');
mkdirSync(HOME, { recursive: true });

let passed = 0; let failed = 0;
function assert(c: boolean, name: string, detail?: string): void {
  if (c) { console.error(`  ok   ${name}`); passed++; } else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// stderr (the person's terminal) names the fix; the MCP instructions (the model's context) stay neutral, so an agent is never invited to kg init an unrelated repository.
const hint = (folder: string) => `knowledge-graph: no KG project in ${folder}; run kg init there to create one`;
const instr = (folder: string) => `knowledge-graph: no KG project in ${folder}; KG tools are off here.`;
/** A folder with its own .git, so the project walk stops there and never reaches a KG above the temp folder. */
function repo(name: string): string { const d = join(BASE, name); mkdirSync(d, { recursive: true }); spawnSync('git', ['init', '-q'], { cwd: d }); return d; }

function baseEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(CLAUDE|KG_|KNOWLEDGE_)/.test(k) && k !== 'TMUX_PANE') env[k] = v;
  return { ...env, HOME, KG_SESSIONS_DIR: join(BASE, 'sessions'), OLLAMA_URL: 'http://127.0.0.1:9', ...extra };
}

/** `kg serve` in `cwd` with a newline-delimited JSON-RPC client on its stdio (the MCP stdio framing). */
function startServe(cwd: string, extra: Record<string, string> = {}) {
  const child = spawn(process.execPath, [CLI, 'serve'], { cwd, env: { ...baseEnv(extra), PWD: cwd }, stdio: ['pipe', 'pipe', 'pipe'] }) as ChildProcessWithoutNullStreams;
  const responses = new Map<number, any>();
  let buf = ''; let err = ''; let junk = 0;
  child.stdout.setEncoding('utf-8');
  child.stderr.setEncoding('utf-8');
  child.stderr.on('data', (d: string) => { err += d; });
  child.stdout.on('data', (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!l) continue;
      try { const m = JSON.parse(l); if (m.id !== undefined) responses.set(m.id, m); } catch { junk++; }
    }
  });
  const send = (m: object) => child.stdin.write(JSON.stringify(m) + '\n');
  async function request(id: number, method: string, params: object = {}): Promise<any> {
    send({ jsonrpc: '2.0', id, method, params });
    const deadline = Date.now() + 10_000;
    while (!responses.has(id) && Date.now() < deadline) await sleep(50);
    return responses.get(id);
  }
  async function initialize(): Promise<any> {
    const r = await request(1, 'initialize', { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'tr5-test', version: '0' } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return r;
  }
  async function exitCode(ms: number): Promise<number | null> {
    const deadline = Date.now() + ms;
    while (child.exitCode === null && child.signalCode === null && Date.now() < deadline) await sleep(50);
    return child.exitCode;
  }
  return { child, request, initialize, exitCode, stderr: () => err, junk: () => junk };
}

async function g1(): Promise<void> {
  console.error('\n[Part G1] kg serve in a folder with no KG: one line of instructions, zero tools, keeps running');
  const folder = repo('noproj');
  const s = startServe(folder);
  try {
    const init = await s.initialize();
    assert(!!init?.result, 'G1: initialize is answered', JSON.stringify(init ?? s.stderr().slice(0, 300)));
    assert(init?.result?.instructions === instr(folder), 'G1: the instructions are the one neutral line naming the folder', init?.result?.instructions);
    assert(!String(init?.result?.instructions).includes('kg init'), 'G1: the instructions never mention kg init (they reach the model)', init?.result?.instructions);
    assert(!!init?.result?.capabilities?.tools, 'G1: the tools capability is advertised (so tools/list is answered)', JSON.stringify(init?.result?.capabilities));
    const list = await s.request(2, 'tools/list');
    assert(Array.isArray(list?.result?.tools) && list.result.tools.length === 0, 'G1: tools/list answers zero tools', JSON.stringify(list));
    await sleep(1500);
    assert(s.child.exitCode === null && s.child.signalCode === null, 'G1: the server is still running (no bare "Connection closed")', `exit ${s.child.exitCode}`);
    assert(s.stderr().split('\n').filter((l) => l.includes(hint(folder))).length === 1, 'G1: stderr holds the kg init hint once', s.stderr().slice(0, 500));
    assert(s.junk() === 0, 'G1: stdout holds only JSON-RPC lines (a stray console.log would corrupt the stdio protocol)', String(s.junk()));
    assert(!existsSync(join(folder, '.knowledge-graph')), 'G1: no .knowledge-graph/ was created');
    assert(!existsSync(join(HOME, '.knowledge-graph', 'registry.json')), 'G1: no project was registered');
    endInput(s.child);
    const code = await s.exitCode(5000);
    assert(code === 0, 'G1: exits 0 when the client closes stdin', `exit ${code}`);
  } finally { if (s.child.exitCode === null) s.child.kill('SIGKILL'); }
}

async function g2(): Promise<void> {
  console.error('\n[Part G2] the folder named is the discovery start folder: CLAUDE_PROJECT_DIR when set');
  const cwd = repo('g2-cwd');
  const start = repo('g2-start');
  const s = startServe(cwd, { CLAUDE_PROJECT_DIR: start });
  try {
    const init = await s.initialize();
    assert(init?.result?.instructions === instr(start), 'G2: the instructions name CLAUDE_PROJECT_DIR', init?.result?.instructions);
  } finally { s.child.kill('SIGKILL'); }
}

function g3(): void {
  console.error('\n[Part G3] kg setup prints the claude mcp add command, not an .mcp.json snippet');
  const r = spawnSync(process.execPath, [CLI, 'setup'], { cwd: BASE, env: baseEnv(), encoding: 'utf-8' });
  const out = r.stdout ?? '';
  assert(r.status === 0, 'G3: kg setup exits 0', `${r.status} ${r.stderr}`);
  assert(out.includes(`claude mcp add --scope user knowledge-graph -- node ${realpathSync(CLI)} serve`), 'G3: it prints the user-scope registration command for this build', out);
  assert(!out.includes('.mcp.json') && !out.includes('mcpServers'), 'G3: no .mcp.json snippet', out);
}

async function main(): Promise<void> {
  const which = process.argv[2];
  const want = (p: string) => !which || which === p;
  console.error('serve without a project (spec 8.3 Part G, TR5)');
  try {
    if (want('G1')) await g1();
    if (want('G2')) await g2();
    if (want('G3')) g3();
  } catch (e) { console.error(`  CRASH ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { rmSync(BASE, { recursive: true, force: true }); }
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main();
