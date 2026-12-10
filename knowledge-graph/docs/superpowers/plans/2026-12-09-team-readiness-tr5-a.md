# Team readiness sub-project 5, part a: `install.sh` and the README (lane install: T1, T2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Read the index first: `docs/superpowers/plans/2026-12-09-team-readiness-tr5.md` (decisions, owner table, constraints).
This part is lane **install**, builder i1 (sonnet, effort medium). Before writing code load the skill
`andrej-karpathy-skills:karpathy-guidelines` (without a Skill tool, Read
`~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`).

**Files you own:** `install.sh`, `scripts/install-test.ts` (new), `README.md`. Touch nothing else.

**Never:** run `install.sh` without the test's environment (temp `HOME`, `KG_HOME`, `KG_BIN_DIR`, hermetic `PATH`);
register anything in the real `~/.claude.json`; reach the network (the "remote" is a temp bare repository); commit;
`git push`. The real `/usr/local/bin/kg`, the real `ccs` (node's bin folder) and the real `claude` must never be
found by the test's `PATH` (the test asserts it).

`mkdir -p /tmp/kg-tr5` once. Each task ends by touching its marker after its done check passed.

---

## Task T1: `install.sh` (spec 7.2 items 1-4) + `scripts/install-test.ts` (spec 8.3 Part D)

**Files:**
- Create: `scripts/install-test.ts`
- Modify: `install.sh` (line numbers are those at HEAD `c6e8854`)

### Step 1: consult the KG

Run from the repository root, unpiped: `kg query "install.sh one install command jq MCP registration"`. Say in one
line what it returned (the consult gate needs it before every edit cycle).

### Step 2: write the failing test `scripts/install-test.ts`

Write this file exactly (it is the whole test):

```ts
#!/usr/bin/env npx tsx
/**
 * install-test: team-readiness spec 8.3 Part D (sub-project 5): install.sh. D0 no jq and no Homebrew stops before
 * anything is written; D1 the remote form `curl -fsSL file://.../install.sh | bash` started in a KG project (Homebrew
 * installs jq, claude registers the MCP server at user scope, the run ends with kg doctor); D2 the local form
 * (`bash <source>/install.sh`) outside a project with the server already registered; D3 the remote form again: the
 * existing clone is pulled, and without claude the registration command is printed.
 * Never touches ~/.knowledge-graph, ~/.claude.json, /usr/local/bin or the network: HOME, KG_HOME and KG_BIN_DIR are
 * temp folders; PATH is hermetic (fake claude, brew, npm; node alone; an allow-list of /usr/bin tools; /bin), so the
 * real kg, ccs and claude are never found; Ollama is skipped (KG_INSTALL_SKIP_OLLAMA=1); npm runs offline and the fake
 * `npm install` links this checkout's node_modules. The remote is a temp bare repository laid out like flutter_tools
 * (no package.json at its root, the package in knowledge-graph/), made from THIS working tree, so the uncommitted
 * install.sh and source are what gets installed. Three real builds: a few minutes.
 * Run: npx tsx scripts/install-test.ts [D0|D1|D2|D3]   (no argument = all; D2 and D3 run D1 first)
 */
import { spawnSync } from 'child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL = join(ROOT, 'install.sh');
const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'kg-tr5-install-')));   // realpath: bash and node print the same paths
const FIX = join(BASE, 'fixture');            // a work repository laid out like flutter_tools
const REMOTE = join(BASE, 'remote.git');      // its bare clone: KG_REPO_URL
const STATE = join(BASE, 'claude-registered'); // the fake claude's "knowledge-graph is registered" flag (D1 sets it, D2 reads it)
const K1 = join(BASE, 'kg-home-1');           // D1 installs here, D3 updates it

let passed = 0; let failed = 0;
function assert(c: boolean, name: string, detail?: string): void {
  if (c) { console.error(`  ok   ${name}`); passed++; } else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}
let n = 0;
function tmp(prefix: string): string { const d = join(BASE, `${prefix}${++n}`); mkdirSync(d, { recursive: true }); return d; }
function write(p: string, text: string): void { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); }
function exe(p: string, text: string): void { write(p, text); chmodSync(p, 0o755); }
const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf-8') : '');
const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
const tail = (s: string) => s.slice(-1500);
function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf-8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
}
/** Where `cmd` resolves on this process's own PATH (used only to find the real npm and jq the fakes delegate to). */
function which(cmd: string): string { return spawnSync('bash', ['-c', `command -v ${cmd}`], { encoding: 'utf-8' }).stdout.trim(); }
/** Where `cmd` resolves on a test PATH ('' = not found). */
function onPath(cmd: string, path: string): string { return spawnSync('/bin/bash', ['-c', `command -v ${cmd}`], { encoding: 'utf-8', env: { PATH: path } }).stdout.trim(); }
function realKgLink(): string { try { return lstatSync('/usr/local/bin/kg').isSymbolicLink() ? readlinkSync('/usr/local/bin/kg') : 'file'; } catch { return 'absent'; } }

const REAL_NPM = which('npm');
const REAL_JQ = which('jq');
// Hermetic PATH parts: node alone (its real folder also holds ccs), an allow-list of /usr/bin tools (jq left out:
// macOS ships /usr/bin/jq), and /bin. Never /usr/local/bin (the real kg).
const NODE_BIN = tmp('bin-node-'); symlinkSync(process.execPath, join(NODE_BIN, 'node'));
const SYS_BIN = tmp('bin-sys-');
for (const t of ['uname', 'dirname', 'basename', 'grep', 'tr', 'sed', 'awk', 'cut', 'git', 'rsync', 'curl', 'pkill', 'head', 'tail', 'env', 'readlink', 'mktemp', 'xargs', 'sort', 'wc', 'find', 'seq']) {
  if (existsSync(`/usr/bin/${t}`)) symlinkSync(`/usr/bin/${t}`, join(SYS_BIN, t));
}
const JQ_ONLY = tmp('bin-jq-'); symlinkSync(REAL_JQ, join(JQ_ONLY, 'jq'));

/**
 * One run's fake tools, logging every call to `log`. npm: `install` drains stdin (a curl | bash install that is not
 * read whole would lose the rest of its script here) and links this checkout's node_modules; anything else runs the
 * real npm (offline by env). claude: drains stdin; `mcp get` succeeds once `mcp add` ran. brew: drains stdin;
 * `install jq` links the real jq into jqDir (on the run's PATH, empty before).
 */
function fakeBin(o: { log: string; claude?: boolean; brew?: boolean }): { dir: string; jqDir: string } {
  const dir = tmp('bin-fake-'); const jqDir = tmp('bin-brewed-');
  exe(join(dir, 'npm'), `#!/bin/sh\necho "npm $*" >> "${o.log}"\nif [ "$1" = install ]; then cat >/dev/null; ln -sfn "${ROOT}/node_modules" node_modules; exit 0; fi\nexec "${REAL_NPM}" "$@"\n`);
  if (o.claude) exe(join(dir, 'claude'), `#!/bin/sh\ncat >/dev/null\necho "claude $*" >> "${o.log}"\nif [ "$1 $2" = "mcp get" ]; then [ -f "${STATE}" ]; exit $?; fi\nif [ "$1 $2" = "mcp add" ]; then touch "${STATE}"; fi\nexit 0\n`);
  if (o.brew) exe(join(dir, 'brew'), `#!/bin/sh\ncat >/dev/null\necho "brew $*" >> "${o.log}"\nif [ "$1 $2" = "install jq" ]; then ln -sf "${REAL_JQ}" "${jqDir}/jq"; fi\nexit 0\n`);
  return { dir, jqDir };
}

/** The installer's environment: no Claude Code, KG or npm variables of this shell; temp HOME; KG_BIN_DIR = <kgHome>-bin. */
function installEnv(kgHome: string, path: string): Record<string, string> {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || /^(CLAUDE|KG_|KNOWLEDGE_|npm_|NPM_)/.test(k) || k === 'TMUX_PANE' || k === 'OLLAMA_URL') continue;
    e[k] = v;
  }
  const home = tmp('home-');
  return {
    ...e, PATH: path, HOME: home, KG_SESSIONS_DIR: join(home, 'sessions'),
    KG_HOME: kgHome, KG_BIN_DIR: `${kgHome}-bin`, KG_REPO_URL: `file://${REMOTE}`, KG_INSTALL_SKIP_OLLAMA: '1',
    OLLAMA_URL: 'http://127.0.0.1:9', npm_config_offline: 'true', npm_config_update_notifier: 'false',
    npm_config_fund: 'false', npm_config_audit: 'false',
  };
}

/** Run the installer: 'curl' pipes it into bash from a file:// URL (the remote form), 'local' runs `bash <script>`. */
function install(how: 'curl' | 'local', cwd: string, env: Record<string, string>, script = INSTALL): { code: number; out: string; all: string } {
  const args = how === 'curl' ? ['-c', 'curl -fsSL "file://$1" | bash', '_', script] : [script];
  const r = spawnSync('/bin/bash', args, { cwd, env: { ...env, PWD: cwd }, encoding: 'utf-8', input: '', timeout: 600_000, maxBuffer: 64 * 1024 * 1024 });
  const out = strip(r.stdout ?? '');
  return { code: r.status ?? -1, out, all: out + strip(r.stderr ?? '') };
}

/** The remote: this working tree's files (tracked and untracked, not ignored) under knowledge-graph/ of a new repo. */
function makeFixture(): void {
  const listed = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf-8' }).stdout.split('\0').filter(Boolean);
  for (const f of listed) {
    if (/^(\.knowledge-graph|\.claude|docs|node_modules|dist)\//.test(f) || !existsSync(join(ROOT, f))) continue;
    const to = join(FIX, 'knowledge-graph', f);
    mkdirSync(dirname(to), { recursive: true });
    cpSync(join(ROOT, f), to);
  }
  write(join(FIX, 'README.md'), 'fixture: the flutter_tools layout\n');
  git(FIX, 'init', '-q', '-b', 'main');
  git(FIX, 'add', '-A');
  git(FIX, 'commit', '-qm', 'fixture');
  git(BASE, 'clone', '-q', '--bare', FIX, REMOTE);
}

function preflight(path: string, label: string): void {
  for (const c of ['kg', 'knowledge-graph', 'ccs']) assert(onPath(c, path) === '', `${label}: ${c} is not on the test PATH`, onPath(c, path));
  const cl = onPath('claude', path);
  assert(cl === '' || cl.startsWith(BASE), `${label}: claude on the test PATH is the fake one or none`, cl);
  assert(spawnSync('/bin/bash', ['-c', 'git --version'], { env: { PATH: path } }).status === 0, `${label}: git runs on the test PATH`);
}

// ---------------------------------------------------------------- D0: no jq, no Homebrew
function d0(): void {
  console.error('\n[Part D0] no jq and no Homebrew: the install stops and names the command, before writing anything');
  const log = join(BASE, 'd0.log');
  const f = fakeBin({ log });
  const path = `${f.dir}:${NODE_BIN}:${SYS_BIN}:/bin`;
  preflight(path, 'D0');
  assert(onPath('jq', path) === '' && onPath('brew', path) === '', 'D0: the test PATH has neither jq nor brew');
  const k0 = join(BASE, 'kg-home-0');
  const r = install('curl', tmp('cwd-'), installEnv(k0, path));
  assert(r.code !== 0, 'D0: the install stops (non-zero exit)', tail(r.all));
  assert(r.all.includes('jq not found') && r.all.includes('brew install jq'), 'D0: it says jq is missing and names the command', tail(r.all));
  assert(!existsSync(k0), 'D0: KG_HOME was not created');
  assert(!read(log).includes('npm install'), 'D0: stopped before npm install', read(log));
}

// ---------------------------------------------------------------- D1: remote form, in a KG project
function d1(): void {
  console.error('\n[Part D1] curl -fsSL file://.../install.sh | bash in a KG project: clone, build, link, jq by brew, MCP at user scope, kg doctor');
  const log = join(BASE, 'd1.log');
  const f = fakeBin({ log, claude: true, brew: true });
  const path = `${f.dir}:${f.jqDir}:${NODE_BIN}:${SYS_BIN}:/bin`;
  preflight(path, 'D1');
  const P = tmp('proj-');
  git(P, 'init', '-q');
  write(join(P, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'tr5-proj', project_name: 'tr5-proj', version: 2 }) + '\n');
  const before = realKgLink();
  const r = install('curl', P, installEnv(K1, path));
  assert(r.code === 0, 'D1: the install exits 0', tail(r.all));
  const calls = read(log);
  assert(/^brew install jq$/m.test(calls), 'D1: jq missing on macOS with Homebrew: brew install jq ran', calls);
  assert(existsSync(join(K1, 'repo', '.git')) && existsSync(join(K1, 'repo', 'knowledge-graph', 'package.json')), 'D1: the remote form cloned KG_REPO_URL into KG_HOME/repo');
  assert(existsSync(join(K1, 'src', 'dist', 'cli.js')) && existsSync(join(K1, 'src', 'package.json')) && !existsSync(join(K1, 'src', '.git')), 'D1: the clone\'s knowledge-graph/ was copied to KG_HOME/src and built there');
  const bin = `${K1}-bin`;
  assert(existsSync(join(bin, 'kg')) && realpathSync(join(bin, 'kg')) === realpathSync(join(K1, 'src', 'dist', 'cli.js')), 'D1: KG_BIN_DIR/kg links to KG_HOME/src/dist/cli.js');
  const v = spawnSync(join(bin, 'kg'), ['--version'], { env: { PATH: `${NODE_BIN}:/usr/bin:/bin`, HOME: tmp('home-') }, encoding: 'utf-8' });
  assert(v.status === 0 && /knowledge-graph v/.test(v.stdout), 'D1: the linked kg runs', `${v.status} ${v.stdout}${v.stderr}`);
  assert(existsSync(join(K1, 'scripts', 'setup-hooks.sh')) && existsSync(join(K1, 'skills', 'kg-beads', 'SKILL.md')), 'D1: hook scripts and skills copied into KG_HOME');
  assert(/^claude mcp get knowledge-graph$/m.test(calls), 'D1: asked claude whether knowledge-graph is registered', calls);
  assert(calls.includes(`claude mcp add --scope user knowledge-graph -- node ${K1}/src/dist/cli.js serve`), 'D1: registered the MCP server at user scope', calls);
  assert(r.all.includes('Skipping Ollama'), 'D1: the Ollama step is skipped by KG_INSTALL_SKIP_OLLAMA=1', tail(r.all));
  const done = r.out.indexOf('Installation complete'); const doc = r.out.indexOf('knowledge-graph doctor');
  assert(done >= 0, 'D1: the whole script ran (a stdin-draining npm, brew and claude did not swallow it)', tail(r.out));
  assert(doc > done, 'D1: started inside a KG project, the install ends with kg doctor', tail(r.out));
  assert(doc > done && r.out.slice(doc).includes(`Project: tr5-proj (${P})`), 'D1: doctor checked the project the install started in', tail(r.out));
  assert(!/command not found/.test(r.all), 'D1: no "command not found"', tail(r.all));
  assert(realKgLink() === before, 'D1: the real /usr/local/bin/kg is untouched', `${before} -> ${realKgLink()}`);
}

// ---------------------------------------------------------------- D2: local form, outside a project, already registered
function d2(): void {
  console.error('\n[Part D2] bash <source>/install.sh outside a project: copy, build, an existing registration left alone, no doctor');
  const log = join(BASE, 'd2.log');
  const f = fakeBin({ log, claude: true });
  const path = `${f.dir}:${JQ_ONLY}:${NODE_BIN}:${SYS_BIN}:/bin`;
  preflight(path, 'D2');
  assert(existsSync(STATE), 'D2: the fake claude already holds a knowledge-graph registration (from D1)');
  const k2 = join(BASE, 'kg-home-2');
  const out = tmp('outside-'); git(out, 'init', '-q');
  const r = install('local', out, installEnv(k2, path), join(FIX, 'knowledge-graph', 'install.sh'));
  assert(r.code === 0, 'D2: the install exits 0', tail(r.all));
  const calls = read(log);
  assert(existsSync(join(k2, 'src', 'dist', 'cli.js')) && !existsSync(join(k2, 'repo')), 'D2: the local form copies the source folder (no clone) and builds it');
  assert(/^claude mcp get knowledge-graph$/m.test(calls) && !calls.includes('mcp add'), 'D2: already registered: nothing added', calls);
  assert(r.all.includes('already registered'), 'D2: it says the registration was left as is', tail(r.all));
  assert(!calls.includes('brew'), 'D2: jq on PATH: Homebrew not called', calls);
  assert(!r.out.includes('knowledge-graph doctor'), 'D2: started outside a KG project: no doctor page', tail(r.out));
}

// ---------------------------------------------------------------- D3: remote form again, update, no claude
function d3(): void {
  console.error('\n[Part D3] the remote form again: the existing clone is pulled; without claude the registration command is printed');
  write(join(FIX, 'knowledge-graph', 'PULLED.txt'), 'pulled\n');
  git(FIX, 'add', '-A');
  git(FIX, 'commit', '-qm', 'second commit');
  git(FIX, 'push', '-q', REMOTE, 'HEAD:main');
  const log = join(BASE, 'd3.log');
  const f = fakeBin({ log });
  const path = `${f.dir}:${JQ_ONLY}:${NODE_BIN}:${SYS_BIN}:/bin`;
  preflight(path, 'D3');
  assert(onPath('claude', path) === '', 'D3: no claude on the test PATH');
  const out = tmp('outside-'); git(out, 'init', '-q');
  const r = install('curl', out, installEnv(K1, path));
  assert(r.code === 0, 'D3: the install exits 0', tail(r.all));
  assert(existsSync(join(K1, 'src', 'PULLED.txt')), 'D3: the existing clone was pulled and copied again');
  assert(r.all.includes(`claude mcp add --scope user knowledge-graph -- node ${K1}/src/dist/cli.js serve`), 'D3: claude not on PATH: the registration command is printed', tail(r.all));
  assert(!read(log).includes('claude '), 'D3: no claude was run', read(log));
}

/**
 * Never run an install.sh that could reach the real machine: it must honour KG_REPO_URL (else it clones from GitHub),
 * KG_BIN_DIR (else it links into /usr/local/bin, where the real kg is), KG_INSTALL_SKIP_OLLAMA, and restart only
 * KG_HOME's daemons (else it kills every KG daemon). Static, before any install runs.
 */
function guard(): boolean {
  const s = read(INSTALL);
  const ok = s.includes('REPO_URL="${KG_REPO_URL:-') && s.includes('BIN_DIR="$KG_BIN_DIR"') && s.includes('KG_INSTALL_SKIP_OLLAMA')
    && s.includes('pkill -f "$KG_HOME/src/dist/daemon.js"') && !s.includes('pkill -f "dist/daemon.js"');
  assert(ok, 'guard: install.sh honours KG_REPO_URL, KG_BIN_DIR, KG_INSTALL_SKIP_OLLAMA and restarts only KG_HOME daemons (else no install runs)');
  return ok;
}

function main(): void {
  const which = process.argv[2];
  const want = (p: string) => !which || which === p;
  console.error('install test (spec 8.3 Part D, TR5)');
  try {
    if (!guard()) throw new Error('install.sh is not safe to run in a test: no install was run');
    makeFixture();
    if (want('D0')) d0();
    if (want('D1') || want('D2') || want('D3')) d1();
    if (want('D2')) d2();
    if (want('D3')) d3();
  } catch (e) { console.error(`  CRASH ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { rmSync(BASE, { recursive: true, force: true }); }
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main();
```

### Step 3: run it and see it fail

Today's `install.sh` ignores `KG_REPO_URL` (it would clone from GitHub: network), ignores `KG_BIN_DIR` (it links into
`/usr/local/bin`, where this Mac's real `kg` lives) and runs `pkill -f "dist/daemon.js"` (it would kill every KG
daemon on the machine). The test's `guard()` therefore refuses to run any install until Step 4 is applied, and that
refusal is the red run:

Run: `npx tsx scripts/install-test.ts`
Expected: `FAIL guard: install.sh honours KG_REPO_URL, ...`, a `CRASH ... no install was run` line,
`Results: 0 passed, 2 failed`, exit 1, and nothing else (no fixture, no install). If you see any other line, stop and
report: do not remove or weaken `guard()`.

### Step 4: change `install.sh`

Apply these edits with Edit (no whole-file Write). Keep every other line as it is.

**4a. Header usage and environment (lines 16-21)** become:

```bash
# Usage:
#   bash install.sh                          # Install from a local source folder (e.g. flutter_tools/knowledge-graph/install.sh)
#   curl -fsSL <raw-url>/install.sh | bash   # Install from remote (clones KG_REPO_URL)
#
# Environment:
#   KG_HOME                 Install directory (default: ~/.knowledge-graph)
#   KG_REPO_URL             Repository the remote form clones (default: https://github.com/maxakak1998/flutter_tools.git)
#   KG_BIN_DIR              Folder for the kg / knowledge-graph links (default: /usr/local/bin if writable, else ~/.local/bin)
#   KG_INSTALL_SKIP_OLLAMA  1 = skip step 7 (Ollama install, start, model pull); used by scripts/install-test.ts
```

**4b. One function, called on the last line.** Right after `set -euo pipefail` (line 23) insert:

```bash

# The whole script is one function called on its last line: `curl ... | bash` then reads every line before it runs
# any, so a command that reads stdin (npm, brew, claude) cannot swallow the rest of the script.
main() {

START_DIR="$PWD"
```

and replace line 26 (`REPO_URL="https://github.com/maxakak1998/flutter_tools.git"`) with:

```bash
REPO_URL="${KG_REPO_URL:-https://github.com/maxakak1998/flutter_tools.git}"
```

At the very end of the file (after the last `echo ""` of the Done block, see 4h) append:

```bash

}

main "$@"
```

Do not re-indent the body: bash does not need it and the diff stays readable.

**4c. jq in step 1.** After line 51 (`command -v npm &>/dev/null || error ...`) and before `info "Installing knowledge-graph to $KG_HOME"`, insert:

```bash

# jq: the generated KG hooks parse their input with it (team-readiness spec 7.2). Checked before anything is written.
if ! command -v jq &>/dev/null; then
  if [ "$(uname)" = "Darwin" ] && command -v brew &>/dev/null; then
    info "jq not found. Installing it with Homebrew..."
    brew install jq || error "Failed to install jq via Homebrew. Run: brew install jq"
    command -v jq &>/dev/null || error "jq is still not on PATH after brew install jq. Open a new shell and re-run this installer."
  else
    error "jq not found (the KG hooks need it). Install it, then re-run this installer: brew install jq (macOS) or sudo apt-get install jq (Debian/Ubuntu)"
  fi
fi
```

**4d. Remote path (lines 71-79)**: the `else` branch of step 2 becomes:

```bash
else
  # Remote: clone (or update) KG_REPO_URL into $KG_HOME/repo, then copy its package folder to $KG_HOME/src, the same
  # place the local form uses, so every later step, the kg links and the MCP registration have one layout.
  # The package is the clone's root, or its knowledge-graph/ folder (the flutter_tools layout).
  info "Cloning from $REPO_URL"
  if [ -d "$KG_HOME/repo/.git" ]; then
    git -C "$KG_HOME/repo" pull --ff-only
  else
    rm -rf "$KG_HOME/repo"
    git clone "$REPO_URL" "$KG_HOME/repo"
  fi
  PKG_SRC="$KG_HOME/repo"
  [ -f "$PKG_SRC/package.json" ] || PKG_SRC="$KG_HOME/repo/knowledge-graph"
  grep -q '"knowledge-graph-mcp"' "$PKG_SRC/package.json" 2>/dev/null || error "No knowledge-graph-mcp package in $REPO_URL (looked in its root and in knowledge-graph/)"
  rm -rf "$KG_HOME/src"
  mkdir -p "$KG_HOME/src"
  rsync -a --exclude='.git' --exclude='node_modules' --exclude='dist' "$PKG_SRC/" "$KG_HOME/src/"
fi
```

Also update the step-2 comment (lines 57-58) to: `# Local: rsync from the script's folder (excludes node_modules, dist)` /
`# Remote: clone or pull KG_REPO_URL into $KG_HOME/repo, rsync its package folder to $KG_HOME/src`.

**4e. Restart only this install's daemons (line 103)** becomes:

```bash
pkill -f "$KG_HOME/src/dist/daemon.js" 2>/dev/null && info "Stopped running daemon(s) — they will respawn with new code." || info "No daemon was running."
```

and the last comment line above it (`# next RPC (client.ts callWithRevive). Safe no-op if none are running.`) gets one more line after it:
`# Only daemons of THIS install (their command line holds $KG_HOME/src/dist/daemon.js), never another install's or a test's.`

**4f. Links (lines 138-155)**: replace from `LINK_TARGET=...` through the closing `fi` of step 6 with:

```bash
LINK_TARGET="$KG_HOME/src/dist/cli.js"

if [ -n "${KG_BIN_DIR:-}" ]; then
  BIN_DIR="$KG_BIN_DIR"
elif [ -w /usr/local/bin ]; then
  BIN_DIR=/usr/local/bin
else
  BIN_DIR="$HOME/.local/bin"
fi
mkdir -p "$BIN_DIR"
ln -sf "$LINK_TARGET" "$BIN_DIR/knowledge-graph"
ln -sf "$LINK_TARGET" "$BIN_DIR/kg"
info "Symlinked to $BIN_DIR/knowledge-graph (alias: kg)"

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    warn "$BIN_DIR is not in your PATH. Add it:"
    echo "  export PATH=\"$BIN_DIR:\$PATH\""
    echo "  # Add to ~/.bashrc or ~/.zshrc to make permanent"
    ;;
esac
```

Update the step-6 comment (line 133) to `# Symlink dist/cli.js -> $KG_BIN_DIR, else /usr/local/bin (writable) or ~/.local/bin`.

**4g. Step 7 can be skipped (lines 162-200).** Wrap the whole of step 7 (from `info "Step 7/8: ..."` through
`ollama pull bge-m3 || warn ...`) in:

```bash
if [ "${KG_INSTALL_SKIP_OLLAMA:-}" = "1" ]; then
  info "Step 7/8: Skipping Ollama (KG_INSTALL_SKIP_OLLAMA=1)"
else
  ...the existing step 7 lines, indented by two more spaces...
fi
```

**4h. Step 8 registers the MCP server; the run ends with `kg doctor` (lines 202-221)** become:

```bash
# ── Step 8: Configure Claude Code MCP server ─────────────────────
# Writes knowledge.json; registers the server at user scope when claude is on PATH and none is registered
# (team-readiness spec 7.2 item 3: it then starts in every repository; kg serve answers with no tools where no KG is).

info "Step 8/8: Configuring Claude Code MCP server..."

node "$KG_HOME/src/dist/cli.js" setup || warn "Auto-setup failed. Run 'knowledge-graph setup' manually."

MCP_ADD="claude mcp add --scope user knowledge-graph -- node $KG_HOME/src/dist/cli.js serve"
if command -v claude &>/dev/null; then
  if claude mcp get knowledge-graph </dev/null &>/dev/null; then
    info "MCP server knowledge-graph is already registered in Claude Code (left as is)"
  elif claude mcp add --scope user knowledge-graph -- node "$KG_HOME/src/dist/cli.js" serve </dev/null; then
    info "Registered the MCP server at user scope: $MCP_ADD"
  else
    warn "Could not register the MCP server. Run: $MCP_ADD"
  fi
else
  warn "claude not found on PATH. After installing Claude Code, run: $MCP_ADD"
fi

# ── Done ─────────────────────────────────────────────────────────

echo ""
echo -e "${GREEN}${BOLD}Installation complete!${NC}"
echo ""
echo "  Next steps:"
echo "    - A project whose KG is committed (.knowledge-graph/ and .claude/): start claude in its root. Nothing else to run."
echo "    - To add a KG to a project: cd into its root, run kg init, then commit .claude/ and .knowledge-graph/"
echo "    - Restart Claude Code to pick up the MCP server"
echo ""

# Spec 7.2 item 4: started inside a KG project (the walk-up rule of kg itself, discoverProject), end with its doctor
# page. doctor exits 1 when a check fails (Ollama stopped, say); the page is the point, so that never fails the install.
if (cd "$START_DIR" && node --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const m = await import(pathToFileURL(process.argv[1]).href); process.exit(m.discoverProject(process.env.CLAUDE_PROJECT_DIR || process.cwd()) ? 0 : 1);' "$KG_HOME/src/dist/project.js") 2>/dev/null; then
  info "Checking the KG project you started in (kg doctor)..."
  (cd "$START_DIR" && node "$KG_HOME/src/dist/cli.js" doctor) || true
fi
```

then the closing `}` and `main "$@"` of 4b.

Also update the header box (lines 4-13): step 1 reads `Check prerequisites (Node.js >= 18, npm, jq)`, step 8
reads `Register the Claude Code MCP server (user scope)`, and add a line `Then: kg doctor when run inside a KG project`
if it fits the box; keep the box shape.

### Step 5: syntax check, then the test

Run: `bash -n install.sh && /bin/bash -n install.sh && echo SYNTAX-OK`
Expected: `SYNTAX-OK` (macOS `/bin/bash` is 3.2: no `[[ -v`, no `declare -A`, no `${x,,}` in your edits).

Run: `npx tsx scripts/install-test.ts`
Expected: `Results: N passed, 0 failed` (about 3-6 minutes: three real `tsc` builds in temp folders; it does not touch
`dist/` of this checkout, so it needs no build lock).

If D1 fails on `git runs on the test PATH`: `/usr/bin/git` is the Xcode shim; report it, do not widen the PATH to
`/usr/bin` (that brings `/usr/bin/jq` and breaks D0).

### Step 6: done check and marker

Run all of:
- `bash -n install.sh && echo SYNTAX-OK` -> `SYNTAX-OK`
- `npx tsx scripts/install-test.ts` -> `0 failed`, exit 0
- `grep -c 'pkill -f "dist/daemon.js"' install.sh` -> `0`
- `grep -c '/usr/local/bin/kg"' install.sh` -> `0` (links go through `$BIN_DIR`)

Then `touch /tmp/kg-tr5/T1.done`.

---

## Task T2: `README.md`: the one install procedure

**Files:**
- Modify: `README.md`

### Step 1: consult the KG

Unpiped: `kg query "README install procedure teammate kg init"`; one line on what it returned.

### Step 2: the failing check

Run:

```bash
grep -c '\.mcp\.json' README.md; grep -c '^## Setup' README.md; \
grep -cF 'curl -fsSL https://raw.githubusercontent.com/maxakak1998/flutter_tools/main/knowledge-graph/install.sh | bash' README.md; \
grep -cF 'claude mcp remove --scope user knowledge-graph' README.md
```

Expected today: `1`, `1`, `0`, `0`. Target: `0`, `0`, `1`, `1`.

### Step 3: rewrite the install parts (Edit, not Write)

1. Replace `## Quick Install` (the section from line 5 to the line before `## CLI Usage`) with this section:

````markdown
## Install

One command per machine. In a project whose KG is committed (its `.knowledge-graph/` config and the `.claude/`
hooks, skills and protocol rule), nothing else is needed: they come with `git clone`.

```bash
git clone --recurse-submodules <project>       # or, in an existing clone: git submodule update --init
bash flutter_tools/knowledge-graph/install.sh  # in a project that carries the KG as a submodule
# or, anywhere:
curl -fsSL https://raw.githubusercontent.com/maxakak1998/flutter_tools/main/knowledge-graph/install.sh | bash
claude                                         # started in the project root
```

The installer:

1. Checks Node.js >= 18, npm and `jq` (the KG hooks need `jq`; on macOS with Homebrew it installs it, otherwise it
   stops and names the command to run).
2. Copies the source to `~/.knowledge-graph/src/` (the curl form clones into `~/.knowledge-graph/repo/` first), runs
   `npm install` and the build, and restarts this install's running KG daemons.
3. Links `kg` and `knowledge-graph` into `/usr/local/bin`, or `~/.local/bin` when that is not writable.
4. Installs Ollama when missing (Homebrew, or the official script), starts it and pulls `bge-m3`.
5. Writes `~/.knowledge-graph/knowledge.json` and registers the MCP server in Claude Code at user scope
   (`claude mcp add --scope user knowledge-graph -- node ~/.knowledge-graph/src/dist/cli.js serve`), unless a server
   named `knowledge-graph` is already registered; without `claude` on `PATH` it prints that command.
6. Started inside a KG project, it ends with that project's `kg doctor` page.

**Update:** run the same command again.

**First session in a clone:** the KG imports the project's whole sync folder once (one embedding per chunk, so it
needs Ollama); KG calls made meanwhile wait for it.

**Without Ollama** (it failed to install, or is stopped): lists, keyword search, beads and session state work;
storing new or changed text fails with `ollama_failed` until Ollama answers; pulled text changes wait and are listed
by `kg sync status`.

| Variable | Meaning |
|----------|---------|
| `KG_HOME` | Install folder (default `~/.knowledge-graph`) |
| `KG_REPO_URL` | Repository the curl form clones (default `https://github.com/maxakak1998/flutter_tools.git`) |
| `KG_BIN_DIR` | Folder for the `kg` links (default `/usr/local/bin` when writable, else `~/.local/bin`) |

### Add a KG to a project (once, by the project's owner)

```bash
cd /path/to/project/root
kg init     # creates .knowledge-graph/ and installs the protocol rule, the skills and the hooks under .claude/
git add .claude .knowledge-graph && git commit -m "chore: add the knowledge graph"
```

After a KG update, `kg init` re-run in the project root refreshes the rule, skills and hooks; commit what it changed.
Teammates only run the install command.

### Remove

`kg uninstall` <one line: what it removes, read from `runUninstall` in `src/cli.ts`>; remove the MCP registration with
`claude mcp remove --scope user knowledge-graph`.
````

   For the `<one line ...>` placeholder: read `runUninstall` (`src/cli.ts`, about line 759) and write in plain words
   what it removes today (files, config, data unless `--keep-data`). Do not claim it removes the `claude mcp add`
   registration: it does not (it edits `~/.claude/settings.json`).

2. In `## CLI Usage`: the `init` line becomes
   `knowledge-graph init [--force] [--overwrite] # Create .knowledge-graph/ here, or catch the project's rule, skills and hooks up`;
   the `setup` line becomes `knowledge-graph setup              # Write config + print the claude mcp add command`;
   the `uninstall` line becomes `knowledge-graph uninstall          # Remove installed files and config (see Remove)`.
   Keep the column alignment of the block.

3. Replace `## Prerequisites` and the whole `## Setup` section (from `## Prerequisites` to the line before
   `## Tool Reference`, i.e. its steps 1-5 with `npm install`, `ollama pull`, `.mcp.json`, `ollama serve`) with:

```markdown
## Prerequisites

Node.js >= 18 with npm, git, and curl for the curl form. The installer provides `jq` (macOS with Homebrew) and
Ollama with the `bge-m3` model. See [Install](#install).
```

4. Troubleshooting: the row `| \`No .knowledge-graph/ found\` | ...` becomes
   `| The knowledge-graph MCP server lists no tools | The session started in a folder with no KG project (the server's instructions say so): start \`claude\` in the project root, or run \`kg init\` there |`.

Nothing else in the README changes.

### Step 4: done check and marker

Run the four greps of Step 2: expected `0`, `0`, `1`, `1`. Also `grep -n '^npm install$\|^ollama serve$' README.md`
prints nothing. Then `touch /tmp/kg-tr5/T2.done`.

Your final report (one message, under 4000 characters): T1 and T2 done or not, the test output line, whether the red
run was skipped (and why), anything that deviated from this part.
