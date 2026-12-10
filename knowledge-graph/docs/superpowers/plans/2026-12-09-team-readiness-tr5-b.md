# Team readiness sub-project 5, part b: `kg serve` without a project, `kg setup`, docs (lane serve: S1, S2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Read the index first: `docs/superpowers/plans/2026-12-09-team-readiness-tr5.md` (decisions, owner table, constraints).
This part is lane **serve**, builder s1 (sonnet, effort medium). Before writing code load the skill
`andrej-karpathy-skills:karpathy-guidelines` (without a Skill tool, Read
`~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`).

**Files you own:** S1: `src/client.ts` (one new exported function and one import), `src/cli.ts` (`runServe`'s
no-project branch and `runSetup`'s printed instructions only), `scripts/serve-noproject-test.ts` (new). S2: `CLAUDE.md`,
`docs/*.md`, `docs/architect/**` (only if `archdocs check` asks), the amendment paragraph in
`docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` 7.2, and README agreement fixes after `T2.done`.

`mkdir -p /tmp/kg-tr5` once. Each task ends by touching its marker after its done check passed.

---

## Task S1: `kg serve` in a folder with no KG (spec 7.2 item 3, TR-8, 8.3 Part G) and `kg setup`'s line

**Why:** `install.sh` now registers the MCP server at user scope, so Claude Code starts `kg serve` in every
repository. Today `runServe` (`src/cli.ts:940-946`) logs one line and exits 1 when no project is found, which Claude
Code shows as a bare "Connection closed". After S1 it answers the MCP handshake with zero tools and one line of
instructions, and lives until the client closes stdin.

**Files:**
- Create: `scripts/serve-noproject-test.ts`
- Modify: `src/client.ts` (imports at lines 6-11; new export after `clientMain`, or at the end of the file)
- Modify: `src/cli.ts` `runServe` (lines 940-946) and `runSetup` (lines 347-364)

### Step 1: consult the KG

From the repository root: `kg query "kg serve MCP server no project instructions"`. Do not cut the output (the
consult gate looks for its `Results for "...` line on stdout). Say in one line what it returned.

### Step 2: write the failing test `scripts/serve-noproject-test.ts`

```ts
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
const line = (folder: string) => `knowledge-graph: no KG project in ${folder}; run kg init there to create one`;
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
  let buf = ''; let err = '';
  child.stdout.setEncoding('utf-8');
  child.stderr.setEncoding('utf-8');
  child.stderr.on('data', (d: string) => { err += d; });
  child.stdout.on('data', (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!l) continue;
      try { const m = JSON.parse(l); if (m.id !== undefined) responses.set(m.id, m); } catch { /* not a JSON-RPC line */ }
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
  return { child, request, initialize, exitCode, stderr: () => err };
}

async function g1(): Promise<void> {
  console.error('\n[Part G1] kg serve in a folder with no KG: one line of instructions, zero tools, keeps running');
  const folder = repo('noproj');
  const s = startServe(folder);
  try {
    const init = await s.initialize();
    assert(!!init?.result, 'G1: initialize is answered', JSON.stringify(init ?? s.stderr().slice(0, 300)));
    assert(init?.result?.instructions === line(folder), 'G1: the instructions are the one line naming the folder', init?.result?.instructions);
    assert(!!init?.result?.capabilities?.tools, 'G1: the tools capability is advertised (so tools/list is answered)', JSON.stringify(init?.result?.capabilities));
    const list = await s.request(2, 'tools/list');
    assert(Array.isArray(list?.result?.tools) && list.result.tools.length === 0, 'G1: tools/list answers zero tools', JSON.stringify(list));
    await sleep(1500);
    assert(s.child.exitCode === null && s.child.signalCode === null, 'G1: the server is still running (no bare "Connection closed")', `exit ${s.child.exitCode}`);
    assert(s.stderr().split('\n').filter((l) => l.includes(line(folder))).length === 1, 'G1: stderr holds the line once', s.stderr().slice(0, 500));
    assert(!existsSync(join(folder, '.knowledge-graph')), 'G1: no .knowledge-graph/ was created');
    assert(!existsSync(join(HOME, '.knowledge-graph', 'registry.json')), 'G1: no project was registered');
    s.child.stdin.end();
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
    assert(init?.result?.instructions === line(start), 'G2: the instructions name CLAUDE_PROJECT_DIR', init?.result?.instructions);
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
```

### Step 3: run it and see it fail

Run (the current build is enough for red): `npx tsx scripts/serve-noproject-test.ts`
Expected: G1 `FAIL G1: initialize is answered` (the server exits 1 at once), G2 FAIL, G3
`FAIL G3: it prints the user-scope registration command` and `FAIL G3: no .mcp.json snippet`.

### Step 4: implement

**4a. `src/client.ts`.** Add to the imports (after line 7):

```ts
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
```

and add this export (after `clientMain`, before the next top-level item, or at the end of the file):

```ts
/** The one line `kg serve` gives when no project is found (spec 7.2 item 3, TR-8). */
export function noProjectLine(folder: string): string {
  return `knowledge-graph: no KG project in ${folder}; run kg init there to create one`;
}

/**
 * `kg serve` in a folder with no KG project. install.sh registers the server at user scope, so Claude Code starts it in
 * every repository; instead of exiting (a bare "Connection closed") it answers the MCP handshake with zero tools and the
 * one line as server instructions, and lives until the client closes stdin. No daemon, no files.
 * McpServer answers tools/list only once a tool is registered, so the tools capability and an empty list are set here.
 */
export async function serveNoProject(folder: string): Promise<void> {
  const line = noProjectLine(folder);
  log(line);
  const server = new McpServer({ name: 'knowledge-graph', version: getRuntimeVersion() }, { capabilities: { tools: {} }, instructions: line });
  server.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
  process.stdin.on('end', () => process.exit(0));
  await server.connect(new StdioServerTransport());
}
```

(`log`, `McpServer`, `StdioServerTransport` and `getRuntimeVersion` are already imported in `client.ts`.)

**4b. `src/cli.ts` `runServe`.** Replace

```ts
  if (!project) {
    log('No .knowledge-graph/ found. Run `knowledge-graph init` first to initialize this project.');
    process.exit(1);
  }
```

with

```ts
  if (!project) {
    // Spec 7.2 item 3 (TR-8): registered at user scope, the server starts in every repository; with no project it
    // answers with zero tools and one line instead of exiting (Claude Code would show a bare "Connection closed").
    const { serveNoProject } = await import('./client.js');
    await serveNoProject(resolve(cliStartDir()));
    return;
  }
```

**4c. `src/cli.ts` `runSetup`.** Delete the `mcpConfig` object (lines 348-356, keep `const cliPath = ...`), and replace
the two lines

```ts
  console.log(`\nTo enable MCP in Claude Code, add .mcp.json to your project root:`);
  console.log(JSON.stringify(mcpConfig, null, 2));
```

with

```ts
  console.log(`\nTo register the MCP server in Claude Code (user scope, once per machine; install.sh does it when claude is on PATH):`);
  console.log(`  claude mcp add --scope user knowledge-graph -- node ${cliPath} serve`);
```

and change the comment `// 3. Print instructions for project-level .mcp.json setup` to
`// 3. Print the user-scope registration command (team-readiness spec 7.2)`. Nothing else in `runSetup` changes.

### Step 5: build and run the tests

Run: `npx tsc --noEmit -p .` -> exit 0.
Run: `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; echo build=$rc` -> `build=0`.
Run: `npx tsx scripts/serve-noproject-test.ts` -> `Results: N passed, 0 failed`.

If G1 fails only on "exits 0 when the client closes stdin": check that nothing else keeps the process alive; do not
replace the `stdin` `end` handler with a timer.

### Step 6: done check and marker

All of these, after the locked build of Step 5:
- `npx tsx scripts/serve-noproject-test.ts` -> `0 failed`
- `npx tsx scripts/project-root-test.ts` -> exit 0 (its Part C starts `kg serve` in a project subfolder)
- `npx tsx scripts/session-test.ts` -> exit 0 (starts `kg serve` in a project)
- `npx tsx scripts/daemon-integration-test.ts` -> exit 0
- `npx tsx scripts/build-artifact-test.ts` -> exit 0
- `npx tsx scripts/team-onboarding-test.ts` -> exit 0 (Part E2: no shipped artifact changed)
- `npx tsc --noEmit -p .` -> exit 0

Then `touch /tmp/kg-tr5/S1.done`.

---

## Task S2: docs through the `sync-docs` skill (last task of TR5)

**Waits for:** `until [ -f /tmp/kg-tr5/T1.done ] && [ -f /tmp/kg-tr5/T2.done ] && [ -f /tmp/kg-tr5/S1.done ]; do sleep 30; done`
(foreground, no `exit` inside the loop; repeat the call if the Bash timeout ends it).

**Lock:** run the whole task under `until mkdir /tmp/kg-docs.lock 2>/dev/null; do sleep 5; done` ... and
`rmdir /tmp/kg-docs.lock` at its end (also when it fails).

### Step 1: consult the KG and load the skill

`kg query "documentation install procedure serve without project"` (output not cut), then load the `sync-docs` skill
(`.claude/skills/sync-docs/SKILL.md`) and follow it for these changes: `install.sh` (jq, remote layout, `KG_REPO_URL`,
`KG_BIN_DIR`, `KG_INSTALL_SKIP_OLLAMA`, MCP registration, closing doctor), `kg serve` without a project, `kg setup`'s
printed line, two new tests.

### Step 2: the edits (each one is required; the skill may find more, which you also make)

1. `CLAUDE.md`, Commands block: the `bash install.sh` comment becomes
   `# Full install: jq, build in ~/.knowledge-graph/src, link kg, Ollama + bge-m3, register MCP (user scope), kg doctor in a KG project`.
2. `CLAUDE.md`, Testing block: add, after the `team-onboarding-test` lines,

   ```bash
   # Team readiness 5 — one install command. install-test: install.sh end to end (spec 8.3 Part D: no jq, curl | bash
   # from a file:// URL in a KG project, the local form, the update path); temp HOME/KG_HOME/KG_BIN_DIR, hermetic PATH,
   # fake claude/brew/npm, no network; three real builds in temp folders (minutes). serve-noproject-test: kg serve with
   # no project (Part G) and kg setup's line; needs `npm run build`.
   npx tsx scripts/install-test.ts
   npx tsx scripts/serve-noproject-test.ts
   ```
3. `CLAUDE.md`, "Operating Mode" paragraph: "If no project is found (...), the server exits with an error instructing
   the user to run `knowledge-graph init`" becomes: with no project it answers the MCP handshake with zero tools and
   one line of instructions (`knowledge-graph: no KG project in <folder>; run kg init there to create one`) and stays
   up until the client closes stdin (`serveNoProject` in `src/client.ts`), because `install.sh` registers the server at
   user scope and Claude Code starts it in every repository.
4. `CLAUDE.md`, Key Files table: rows for `scripts/install-test.ts` and `scripts/serve-noproject-test.ts`, one line
   each, same wording style as the `team-onboarding-test.ts` row.
5. `CLAUDE.md`, CLI table: the `serve[:PORT]` row adds "; with no project: zero tools and one instructions line, no
   exit"; the `setup` row becomes "Write default config + print the `claude mcp add --scope user` command".
6. `docs/mcp-server.md`: the `setup` row (line 59) as in 5; the startup flow line 109
   (`If not found: log error, exit with "run kg init first"`) becomes the no-project server.
7. `docs/claude-interaction.md:67`: "If none is found, the server exits with an error." becomes the no-project server.
8. `docs/hooks-deep-dive.md` (lines 739-741, the `install.sh` block): list what it does now (checks `jq`, copies
   `scripts/` and `skills/` to `~/.knowledge-graph/`, builds in `~/.knowledge-graph/src`, links `kg`, registers the
   MCP server). Other stale lines you notice in that file that are not about install or serve: list them in your
   report, do not fix them (not TR5).
9. The spec `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md`, section 7.2: after its item list, add one
   paragraph starting `**Amended by the sub-project 5 plan (docs/superpowers/plans/2026-12-09-team-readiness-tr5.md).**`
   naming decisions 2, 3, 4, 5 and 1 of the index in one sentence each (remote clone in `$KG_HOME/repo`, build in
   `$KG_HOME/src`; registration `node <KG_HOME>/src/dist/cli.js serve`; `KG_BIN_DIR`, `KG_INSTALL_SKIP_OLLAMA` and the
   scoped daemon restart; Parts D and G in their own test files).
10. README agreement: read `README.md` (T2 wrote it) against `install.sh` and the CLI; fix only a factual mismatch, and
    say which in your report.

### Step 3: done check and marker

- `grep -rn "server exits with an error\|exit with \"run kg init first\"\|instructing the user to run" CLAUDE.md docs/*.md` -> nothing
- `grep -n "\.mcp\.json" README.md CLAUDE.md docs/*.md` -> nothing
- `grep -c "install-test.ts\|serve-noproject-test.ts" CLAUDE.md` -> at least `4`
- `grep -c "Amended by the sub-project 5 plan" docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` -> `1`
- `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check` -> `0 violation(s)` (no new `src/` file was
  added, so no `owns` change is expected; if it reports something, fix it per the `architect-docs` skill and say so)

`rmdir /tmp/kg-docs.lock`, then `touch /tmp/kg-tr5/S2.done`.

Your final report (one message, under 4000 characters): S1 and S2 done or not, the test output lines, the stale
lines found and not fixed, anything that deviated from this part.
