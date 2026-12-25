#!/usr/bin/env npx tsx
/**
 * install-test: team-readiness spec 8.3 Part D (sub-project 5): install.sh. D0 no jq and no Homebrew stops before
 * anything is written; D1 the remote form `curl -fsSL file://.../install.sh | bash` started in a KG project (Homebrew
 * installs jq, claude registers the MCP server at user scope, the run ends with kg doctor); D2 the local form
 * (`bash <source>/install.sh`) outside a project with the server already registered; D3 the remote form again: the
 * existing clone is pulled, and without claude the registration command is printed; D4 the review hardening (rsync, KG_HOME with a
 * trailing slash and a space, a foreign kg kept, a failed upgrade build, a changed KG_REPO_URL); D5 the release channel
 * (KG_REF: a branch, a tag, a commit id, a missing ref, an old clone on main) and .install-source.json (also in D1-D4); D6 the
 * piped installer started inside the package folder of a clone (remote form) against `bash install.sh` there (local form).
 * The fixture remote has an env/live branch, the default KG_REF.
 * Never touches ~/.knowledge-graph, ~/.claude.json, /usr/local/bin or the network: HOME, KG_HOME and KG_BIN_DIR are
 * temp folders; PATH is hermetic (fake claude, brew, npm; node alone; an allow-list of /usr/bin tools; /bin), so the
 * real kg, ccs and claude are never found; Ollama is skipped (KG_INSTALL_SKIP_OLLAMA=1); npm runs offline and the fake
 * `npm install` links this checkout's node_modules. The remote is a temp bare repository laid out like flutter_tools
 * (no package.json at its root, the package in knowledge-graph/), made from THIS working tree, so the uncommitted
 * install.sh and source are what gets installed. Six real builds: several minutes.
 * Run: npx tsx scripts/install-test.ts [D0|D1|D2|D3|D4|D5|D6]   (no argument = all; D2 and D3 run D1 first)
 */
import { spawnSync } from 'child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { writeExe } from './fixtures/exe.js';
import { ownCommit } from '../src/build-stamp.js';
import { createApproval, readApproval } from '../src/approvals/store.js';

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
function exe(p: string, text: string): void { writeExe(p, text); }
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
const SYS_TOOLS = ['uname', 'dirname', 'basename', 'grep', 'tr', 'sed', 'awk', 'cut', 'git', 'rsync', 'curl', 'pkill', 'head', 'tail', 'env', 'readlink', 'mktemp', 'xargs', 'sort', 'wc', 'find', 'seq', 'touch'];
function sysBin(without: string[] = []): string {
  const d = tmp('bin-sys-');
  for (const t of SYS_TOOLS) if (!without.includes(t) && existsSync(`/usr/bin/${t}`)) symlinkSync(`/usr/bin/${t}`, join(d, t));
  return d;
}
const SYS_BIN = sysBin();
// /bin of the hermetic PATH: on macOS a plain folder, on Linux a link to /usr/bin, which holds jq, rsync and more of what these
// cases take away. So it is a folder of links to every /bin tool except those the cases control.
const NOT_IN_BIN = new Set(['jq', 'rsync', 'brew', 'kg', 'claude', 'ccs']);
const PLAIN_BIN = tmp('bin-plain-');
for (const t of readdirSync('/bin')) if (!NOT_IN_BIN.has(t)) { try { symlinkSync(join('/bin', t), join(PLAIN_BIN, t)); } catch { /* duplicate or unreadable */ } }
const JQ_ONLY = tmp('bin-jq-'); symlinkSync(REAL_JQ, join(JQ_ONLY, 'jq'));

/**
 * One run's fake tools, logging every call to `log`. npm: `install` drains stdin (a curl | bash install that is not
 * read whole would lose the rest of its script here) and links this checkout's node_modules; anything else runs the
 * real npm (offline by env). claude: drains stdin; `mcp get` succeeds once `mcp add` ran, or when the cwd holds an .mcp.json naming knowledge-graph (project scope). brew: drains stdin;
 * `install jq` links the real jq into jqDir (on the run's PATH, empty before).
 */
function fakeBin(o: { log: string; claude?: boolean; brew?: boolean }): { dir: string; jqDir: string } {
  const dir = tmp('bin-fake-'); const jqDir = tmp('bin-brewed-');
  exe(join(dir, 'npm'), `#!/bin/sh\necho "npm $*" >> "${o.log}"\nif [ "$1" = install ]; then cat >/dev/null; ln -sfn "${ROOT}/node_modules" node_modules; exit 0; fi\nif [ "$1 $2" = "run build" ] && [ -n "$FAKE_NPM_FAIL" ]; then echo "fake tsc failure" >&2; exit 1; fi\nexec "${REAL_NPM}" "$@"\n`);
  if (o.claude) exe(join(dir, 'claude'), `#!/bin/sh\ncat >/dev/null\necho "claude $*" >> "${o.log}"\nif [ "$1 $2" = "mcp get" ]; then [ -f "${STATE}" ] && exit 0; grep -qs knowledge-graph "$PWD/.mcp.json" && exit 0; exit 1; fi\nif [ "$1 $2" = "mcp add" ]; then touch "${STATE}"; fi\nexit 0\n`);
  if (o.brew) exe(join(dir, 'brew'), `#!/bin/sh\ncat >/dev/null\necho "brew $*" >> "${o.log}"\nif [ "$1 $2" = "install jq" ]; then ln -sf "${REAL_JQ}" "${jqDir}/jq"; fi\nexit 0\n`);
  // The installer reaches for Homebrew only on Darwin; a fake brew comes with a uname that says so, so the "macOS with Homebrew" cases run on Linux too.
  if (o.brew) exe(join(dir, 'uname'), '#!/bin/sh\nif [ $# -eq 0 ]; then echo Darwin; else exec /usr/bin/uname "$@"; fi\n');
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
  git(FIX, 'push', '-q', REMOTE, 'HEAD:refs/heads/env/live');   // the default KG_REF
}
function rev(dir: string, ref: string): string { return spawnSync('git', ['-C', dir, 'rev-parse', ref], { encoding: 'utf-8' }).stdout.trim(); }
function record(home: string): Record<string, unknown> { try { return JSON.parse(read(join(home, 'src', '.install-source.json'))); } catch { return {}; } }
/** The last non-empty output line of an install. */
function lastLine(out: string): string { return out.split('\n').map((l) => l.trim()).filter(Boolean).pop()?.replace(/^==> /, '') ?? ''; }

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
  const path = `${f.dir}:${NODE_BIN}:${SYS_BIN}:${PLAIN_BIN}`;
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
  const path = `${f.dir}:${f.jqDir}:${NODE_BIN}:${SYS_BIN}:${PLAIN_BIN}`;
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
  const r1 = record(K1);
  assert(r1.form === 'remote' && r1.ref === 'env/live' && r1.kind === 'branch' && r1.commit === rev(REMOTE, 'refs/heads/env/live') && r1.repo === `file://${REMOTE}` && typeof r1.installed_at === 'string', 'D1: no KG_REF installs env/live; .install-source.json names the remote, ref, kind, commit and time', JSON.stringify(r1));
  const own1 = ownCommit(join(K1, 'src'));
  assert(own1.ok && own1.commit === rev(REMOTE, 'refs/heads/env/live'), 'D1 (E-13): ownCommit of the remote install gives the installed commit', JSON.stringify(own1));
  assert(lastLine(r.out).startsWith('Installed from: env/live (branch) @ '), 'D1: the installer\'s last line names the source', lastLine(r.out));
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
  assert(!existsSync(join(K1, 'src', '.mcp.json')), 'D1: the package .mcp.json (a project-scope server) is not copied into KG_HOME/src');
  assert(/^claude mcp add /m.test(calls), 'D1: on a fresh machine mcp add ran (project scope did not fool mcp get)', calls);
  assert(!/command not found/.test(r.all), 'D1: no "command not found"', tail(r.all));
  assert(realKgLink() === before, 'D1: the real /usr/local/bin/kg is untouched', `${before} -> ${realKgLink()}`);
}

// ---------------------------------------------------------------- D2: local form, outside a project, already registered
function d2(): void {
  console.error('\n[Part D2] bash <source>/install.sh outside a project: copy, build, an existing registration left alone, no doctor');
  const log = join(BASE, 'd2.log');
  const f = fakeBin({ log, claude: true });
  const path = `${f.dir}:${JQ_ONLY}:${NODE_BIN}:${SYS_BIN}:${PLAIN_BIN}`;
  preflight(path, 'D2');
  assert(existsSync(STATE), 'D2: the fake claude already holds a knowledge-graph registration (from D1)');
  const k2 = join(BASE, 'kg-home-2');
  const out = tmp('outside-'); git(out, 'init', '-q');
  // R-4: a project on this machine (in this HOME's project list) that lacks kg-nudge-plan-capture.sh is named by the install
  const env2 = installEnv(k2, path);
  const regProj = realpathSync(tmp('registered-'));
  git(regProj, 'init', '-q'); // close-asks lists the working copies with git
  const initEnv: NodeJS.ProcessEnv = { ...process.env, HOME: env2.HOME, KG_SESSIONS_DIR: env2.KG_SESSIONS_DIR, OLLAMA_URL: 'http://127.0.0.1:9' };
  delete initEnv.CLAUDE_PROJECT_DIR;
  const ini = spawnSync(join(ROOT, 'node_modules', '.bin', 'tsx'), [join(ROOT, 'src', 'cli.ts'), 'init'], { cwd: regProj, env: initEnv, encoding: 'utf-8', timeout: 120_000 });
  assert(ini.status === 0, 'D2 setup: kg init in the registered project', `${ini.stdout}${ini.stderr}`.slice(-300));
  rmSync(join(regProj, '.claude', 'hooks', 'kg-nudge-plan-capture.sh'));
  // R-13: the project sets no approval point and has an open Epic and an open output question
  const regKg = join(regProj, '.knowledge-graph');
  const shared = JSON.parse(read(join(regKg, 'settings.json')));
  delete shared.pr.approvals;
  write(join(regKg, 'settings.json'), JSON.stringify(shared));
  const question = (kind: 'epic' | 'output'): string => createApproval(regKg, { kind, work: `${kind}-work`, subject: { hash: `sha256:${'a'.repeat(64)}` }, askedBy: 'lead-s' }).id;
  const [epicId, outputId] = [question('epic'), question('output')];
  const epicFile = join(regKg, 'state', 'approvals', `${epicId}.json`);
  const epicBefore = read(epicFile);
  const r = install('local', out, env2, join(FIX, 'knowledge-graph', 'install.sh'));
  assert(r.code === 0, 'D2: the install exits 0', tail(r.all));
  const at = (t: string): number => r.out.indexOf(t);
  const chk = `${regProj}: 1 missing: run kg init there`;
  assert(at(chk) > at('Checking the KG projects on this machine (kg projects check)') && at('Checking the KG projects on this machine') >= 0 && at(chk) < at('Installed from:') && r.out.includes('0 up to date, 1 behind, 0 not found'), 'D2 (R-4): the install prints the behind project after its check line and before the Installed from line', tail(r.out));
  const closing = 'Closing approval questions the agent now decides (kg projects close-asks)';
  const closed = `closed output ${outputId} in ${regProj}: the agent decides output here`;
  assert(at(closing) > at(chk) && at(closed) > at(closing) && at(closed) < at('Installed from:') && readApproval(regKg, outputId)?.status === 'stale', 'D2 (R-13): the install closes the open output question, after the check and before the Installed from line', tail(r.out));
  assert(read(epicFile) === epicBefore, 'D2 (R-13): the open Epic question is left byte for byte');
  const calls = read(log);
  const r2r = record(k2);
  assert(r2r.form === 'local' && r2r.folder === join(FIX, 'knowledge-graph') && r2r.commit === rev(FIX, 'HEAD') && r2r.dirty === false && typeof r2r.installed_at === 'string', 'D2: the local form records the folder, its HEAD and dirty=false', JSON.stringify(r2r));
  const own2 = ownCommit(join(k2, 'src'));
  assert(own2.ok && own2.commit === rev(FIX, 'HEAD'), 'D2 (E-13): ownCommit of the clean local install gives its commit', JSON.stringify(own2));
  // a local install from a folder with one edited file: unusable, with the dirty reason (a copy, so FIX stays as the other parts expect)
  const dirtyFix = tmp('dirty-fix-'); cpSync(FIX, dirtyFix, { recursive: true });
  write(join(dirtyFix, 'knowledge-graph', 'README.md'), 'edited and not committed\n');
  const k2d = join(BASE, 'kg-home-2d');
  const rd = install('local', out, installEnv(k2d, path), join(dirtyFix, 'knowledge-graph', 'install.sh'));
  const own2d = ownCommit(join(k2d, 'src'));
  assert(rd.code === 0 && record(k2d).dirty === true && !own2d.ok && own2d.why === 'the installed kg was installed from a folder with uncommitted changes', 'D2 (E-13): ownCommit of a local install from a folder with an edited file is unusable, with the dirty reason', tail(rd.all) + JSON.stringify([record(k2d), own2d]));
  assert(lastLine(r.out).includes('local folder') && lastLine(r.out).includes('(not a release)'), 'D2: the last line says the install is not a release', lastLine(r.out));
  assert(!existsSync(join(k2, 'src', '.mcp.json')), 'D2: the local copy leaves the package .mcp.json out too');
  assert(existsSync(join(k2, 'src', 'dist', 'cli.js')) && !existsSync(join(k2, 'repo')), 'D2: the local form copies the source folder (no clone) and builds it');
  assert(/^claude mcp get knowledge-graph$/m.test(calls) && !calls.includes('mcp add'), 'D2: already registered: nothing added', calls);
  assert(r.all.includes('already registered'), 'D2: it says the registration was left as is', tail(r.all));
  assert(!calls.includes('brew'), 'D2: jq on PATH: Homebrew not called', calls);
  assert(!r.out.includes('knowledge-graph doctor'), 'D2: started outside a KG project: no doctor page', tail(r.out));
}

// ---------------------------------------------------------------- D3: remote form again, update, no claude
function d3(): void {
  const r1Commit = record(K1).commit;
  console.error('\n[Part D3] the remote form again: the existing clone is pulled; without claude the registration command is printed');
  write(join(FIX, 'knowledge-graph', 'PULLED.txt'), 'pulled\n');
  git(FIX, 'add', '-A');
  git(FIX, 'commit', '-qm', 'second commit');
  git(FIX, 'push', '-q', REMOTE, 'HEAD:main');
  git(FIX, 'push', '-q', REMOTE, 'HEAD:refs/heads/env/live');   // env/live moves: the re-run installs the new commit
  const log = join(BASE, 'd3.log');
  const f = fakeBin({ log });
  const path = `${f.dir}:${JQ_ONLY}:${NODE_BIN}:${SYS_BIN}:${PLAIN_BIN}`;
  preflight(path, 'D3');
  assert(onPath('claude', path) === '', 'D3: no claude on the test PATH');
  const out = tmp('outside-'); git(out, 'init', '-q');
  const r = install('curl', out, installEnv(K1, path));
  assert(r.code === 0, 'D3: the install exits 0', tail(r.all));
  assert(existsSync(join(K1, 'src', 'PULLED.txt')), 'D3: env/live moved, the re-run installed the new commit');
  assert(record(K1).commit === rev(REMOTE, 'refs/heads/env/live') && record(K1).commit !== r1Commit, 'D3: the record names the new commit', JSON.stringify(record(K1)));
  assert(r.all.includes(`claude mcp add --scope user knowledge-graph -- node ${K1}/src/dist/cli.js serve`), 'D3: claude not on PATH: the registration command is printed', tail(r.all));
  assert(!read(log).includes('claude '), 'D3: no claude was run', read(log));
}

// ---------------------------------------------------------------- D4: hardening (review of TR5)
function alive(pid: number): boolean { try { process.kill(pid, 0); return true; } catch { return false; } }
function pause(ms: number): void { spawnSync('/bin/sleep', [String(ms / 1000)]); }
function d4(): void {
  console.error('\n[Part D4] no rsync; KG_HOME with a trailing slash and a space; a foreign kg file kept; quoted command; remote URL change; failed upgrade keeps the old build');
  const log = join(BASE, 'd4.log');
  // a. rsync is a prerequisite: named before anything is written.
  const fa = fakeBin({ log });
  const noRsync = `${fa.dir}:${JQ_ONLY}:${NODE_BIN}:${sysBin(['rsync'])}:${PLAIN_BIN}`;
  assert(onPath('rsync', noRsync) === '', 'D4: the test PATH has no rsync');
  const ka = join(BASE, 'kg-home-4a');
  const ra = install('local', tmp('cwd-'), installEnv(ka, noRsync), join(FIX, 'knowledge-graph', 'install.sh'));
  assert(ra.code !== 0 && ra.all.includes('rsync not found'), 'D4: without rsync the install stops and says so', tail(ra.all));
  assert(!existsSync(ka), 'D4: KG_HOME was not created without rsync');

  // b. KG_HOME = "<base>/kg home 4/" (space, trailing slash), a kg of someone else in KG_BIN_DIR, no claude on PATH.
  const f = fakeBin({ log });
  const path = `${f.dir}:${JQ_ONLY}:${NODE_BIN}:${SYS_BIN}:${PLAIN_BIN}`;
  const K4R = join(BASE, 'kg home 4');
  const other = join(BASE, 'other-install', 'src', 'dist', 'daemon.js');
  const sleepers: number[] = [];
  const sleeper = (p: string): number => {
    const r = spawnSync('/bin/bash', ['-c', `(exec -a "node ${p}" sleep 300) >/dev/null 2>&1 & echo $!`], { encoding: 'utf-8' });
    const pid = Number(r.stdout.trim()); sleepers.push(pid); return pid;
  };
  try {
    const mine = sleeper(`${K4R}/src/dist/daemon.js`);
    const foreign = sleeper(other);
    pause(500);
    assert(alive(mine) && alive(foreign), 'D4: both fake daemons run before the install');
    const bin4 = tmp('bin4-');
    write(join(bin4, 'kg'), 'somebody else\'s kg\n');
    const env = { ...installEnv(`${K4R}/`, path), KG_BIN_DIR: bin4 };
    const r = install('curl', tmp('outside-'), env);
    assert(r.code === 0, 'D4: the install exits 0', tail(r.all));
    pause(500);
    assert(!alive(mine), 'D4: the daemon of this install died although KG_HOME had a trailing slash', tail(r.all));
    assert(alive(foreign), 'D4: a daemon of another install survived');
    assert(lstatSync(join(bin4, 'kg')).isFile() && read(join(bin4, 'kg')) === 'somebody else\'s kg\n', 'D4: a regular file named kg in KG_BIN_DIR is kept');
    assert(r.all.includes('exists and is not a kg link'), 'D4: it warns that it left kg alone', tail(r.all));
    assert(lstatSync(join(bin4, 'knowledge-graph')).isSymbolicLink(), 'D4: knowledge-graph was linked as usual');
    assert(r.all.includes(`claude mcp add --scope user knowledge-graph -- node ${K4R.replace(/ /g, '\\ ')}/src/dist/cli.js serve`), 'D4: the printed registration command is shell-quoted', tail(r.all));

    // c. a changed KG_REPO_URL moves the clone's origin; a failed build on upgrade keeps the old install.
    const REMOTE2 = join(BASE, 'remote2.git'); const W2 = join(BASE, 'work2');
    git(BASE, 'clone', '-q', '--bare', REMOTE, REMOTE2);
    git(BASE, 'clone', '-q', REMOTE2, W2);
    write(join(W2, 'knowledge-graph', 'NEW.txt'), 'new\n');
    git(W2, 'add', '-A'); git(W2, 'commit', '-qm', 'new remote'); git(W2, 'push', '-q', 'origin', 'HEAD:main'); git(W2, 'push', '-q', 'origin', 'HEAD:refs/heads/env/live');
    const recBefore = read(join(K4R, 'src', '.install-source.json'));
    const f2 = fakeBin({ log });
    const path2 = `${f2.dir}:${JQ_ONLY}:${NODE_BIN}:${SYS_BIN}:${PLAIN_BIN}`;
    const r2 = install('curl', tmp('outside-'), { ...installEnv(`${K4R}/`, path2), KG_BIN_DIR: bin4, KG_REPO_URL: `file://${REMOTE2}`, FAKE_NPM_FAIL: '1' });
    assert(r2.code !== 0, 'D4: a build that fails on upgrade fails the install', tail(r2.all));
    assert(existsSync(join(K4R, 'src', 'dist', 'cli.js')), 'D4: the old KG_HOME/src/dist/cli.js is still there after the failed upgrade', tail(r2.all));
    assert(!existsSync(join(K4R, 'src', 'NEW.txt')), 'D4: the failed upgrade did not replace the old source');
    assert(recBefore.includes('"form"') && read(join(K4R, 'src', '.install-source.json')) === recBefore, 'D4: the failed build kept the old .install-source.json', read(join(K4R, 'src', '.install-source.json')));
    const origin = spawnSync('git', ['-C', join(K4R, 'repo'), 'remote', 'get-url', 'origin'], { encoding: 'utf-8' }).stdout.trim();
    assert(origin === `file://${REMOTE2}` && existsSync(join(K4R, 'repo', 'knowledge-graph', 'NEW.txt')), 'D4: the existing clone follows a changed KG_REPO_URL', origin);
  } finally { for (const p of sleepers) if (alive(p)) process.kill(p, 'SIGKILL'); }
}

// ---------------------------------------------------------------- D5: release channel (KG_REF)
function d5(): void {
  console.error('\n[Part D5] KG_REF: a branch (that also exists as a tag), a tag, a commit id, a missing ref, an old clone left on main');
  const W5 = join(BASE, 'work5');
  git(BASE, 'clone', '-q', REMOTE, W5);
  const commit = (file: string): string => { write(join(W5, 'knowledge-graph', file), `${file}\n`); git(W5, 'add', '-A'); git(W5, 'commit', '-qm', file); return rev(W5, 'HEAD'); };
  const c1 = commit('TAG.txt');
  const c2 = commit('DEV.txt');                      // env/dev
  git(W5, 'push', '-q', 'origin', 'HEAD:refs/heads/env/dev');
  git(W5, 'tag', 'rel-1', c1); git(W5, 'push', '-q', 'origin', 'refs/tags/rel-1');
  git(W5, 'checkout', '-q', '-b', 'decoy', c1);
  const c3 = commit('DECOY.txt');                    // a TAG named env/dev, like the branch: the branch must win
  git(W5, 'tag', 'env/dev', c3); git(W5, 'push', '-q', 'origin', 'refs/tags/env/dev');

  const log = join(BASE, 'd5.log');
  const f = fakeBin({ log });
  const path = `${f.dir}:${JQ_ONLY}:${NODE_BIN}:${SYS_BIN}:${PLAIN_BIN}`;
  preflight(path, 'D5');
  const K5 = join(BASE, 'kg-home-5');
  // An old installer's clone: on main, with a local commit of its own.
  mkdirSync(K5, { recursive: true });
  git(K5, 'clone', '-q', REMOTE, join(K5, 'repo'));
  write(join(K5, 'repo', 'knowledge-graph', 'LOCAL-ONLY.txt'), 'local\n');
  git(join(K5, 'repo'), 'add', '-A'); git(join(K5, 'repo'), 'commit', '-qm', 'local work');
  const run = (ref: string, extra: Record<string, string> = {}) => install('curl', tmp('outside-'), { ...installEnv(K5, path), KG_REF: ref, ...extra });

  const a = run('env/dev');
  assert(a.code === 0, 'D5: KG_REF=env/dev (branch, and a tag of the same name) installs', tail(a.all));
  assert(record(K5).kind === 'branch' && record(K5).ref === 'env/dev' && record(K5).commit === c2, 'D5: the branch won over the tag of the same name (E-2)', JSON.stringify(record(K5)));
  assert(existsSync(join(K5, 'src', 'DEV.txt')) && !existsSync(join(K5, 'src', 'DECOY.txt')), 'D5: the branch\'s files are installed, the tag\'s are not');
  const sym = spawnSync('git', ['-C', join(K5, 'repo'), 'symbolic-ref', '-q', 'HEAD'], { encoding: 'utf-8' });
  assert(sym.status !== 0 && rev(join(K5, 'repo'), 'HEAD') === c2 && !existsSync(join(K5, 'src', 'LOCAL-ONLY.txt')), 'D5: a clone left on main with local history was moved to the ref, detached, no merge (E-1)', sym.stdout);
  assert(lastLine(a.out).startsWith('Installed from: env/dev (branch) @ '), 'D5: the last line names the source', lastLine(a.out));

  const t = run('rel-1');
  assert(t.code === 0 && record(K5).kind === 'tag' && record(K5).commit === c1 && existsSync(join(K5, 'src', 'TAG.txt')) && !existsSync(join(K5, 'src', 'DEV.txt')), 'D5: KG_REF=<tag> installs the tagged commit', tail(t.all) + JSON.stringify(record(K5)));

  const c = run(c2);
  assert(c.code === 0 && record(K5).kind === 'commit' && record(K5).ref === c2 && record(K5).commit === c2 && existsSync(join(K5, 'src', 'DEV.txt')), 'D5: KG_REF=<commit id> installs that commit', tail(c.all) + JSON.stringify(record(K5)));

  const before = read(join(K5, 'src', '.install-source.json'));
  const m = run('no-such-ref');
  assert(m.code !== 0 && m.all.includes(`KG_REF no-such-ref not found in file://${REMOTE}`), 'D5: a missing ref stops and names the ref and the repository', tail(m.all));
  assert(read(join(K5, 'src', '.install-source.json')) === before && existsSync(join(K5, 'src', 'dist', 'cli.js')) && existsSync(join(K5, 'src', 'DEV.txt')) && !existsSync(join(K5, 'src.new')), 'D5: the old install and its record are untouched, nothing half-built is left', tail(m.all));
  const short = run('deadbeefdeadbeef');
  assert(short.code !== 0 && short.all.includes('KG_REF deadbeefdeadbeef not found'), 'D5: an unknown commit id stops the same way', tail(short.all));
}

// ---------------------------------------------------------------- D6: piped from inside a clone's package folder
function d6(): void {
  console.error('\n[Part D6] curl | bash started in the package folder of a clone installs the release ref; bash install.sh there installs the folder');
  const W6 = join(BASE, 'work6');
  git(BASE, 'clone', '-q', REMOTE, W6);
  const pkg = join(W6, 'knowledge-graph');           // a package folder: it holds package.json
  assert(existsSync(join(pkg, 'package.json')), 'D6: the clone has a package folder with package.json');
  const log = join(BASE, 'd6.log');
  const f = fakeBin({ log });
  const path = `${f.dir}:${JQ_ONLY}:${NODE_BIN}:${SYS_BIN}:/bin`;
  preflight(path, 'D6');
  const K6 = join(BASE, 'kg-home-6');
  const p = install('curl', pkg, installEnv(K6, path));
  assert(p.code === 0, 'D6: the piped installer started in the package folder runs', tail(p.all));
  assert(record(K6).form === 'remote' && record(K6).ref === 'env/live', 'D6: it installed the release ref (form remote), not the folder', JSON.stringify(record(K6)));
  assert(!p.all.includes('Installing from local source'), 'D6: it did not say it installs from local source');
  // the local form from the same folder installs that folder
  const K6b = join(BASE, 'kg-home-6b');
  const l = install('local', pkg, installEnv(K6b, path), join(pkg, 'install.sh'));
  assert(l.code === 0 && record(K6b).form === 'local' && record(K6b).folder === pkg, 'D6: bash install.sh in that folder still installs the folder (form local)', tail(l.all) + JSON.stringify(record(K6b)));
  // E-9: outside any clone the piped form is remote as before
  const o = install('curl', tmp('outside-'), installEnv(join(BASE, 'kg-home-6c'), path));
  assert(o.code === 0 && record(join(BASE, 'kg-home-6c')).form === 'remote', 'D6/E-9: piped outside any clone: remote form', tail(o.all));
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
    if (want('D4')) d4();
    if (want('D5')) d5();
    if (want('D6')) d6();
  } catch (e) { console.error(`  CRASH ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { rmSync(BASE, { recursive: true, force: true }); }
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main();
