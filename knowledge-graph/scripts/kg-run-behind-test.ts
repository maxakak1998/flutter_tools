#!/usr/bin/env npx tsx
/**
 * The wrapper kg-run.sh with a kg that is behind the project (bead knowle-er5t2im): the format of kg (version.js beside the file the
 * `kg` link leads to) is lower than `kg_format` of the project. Generated hooks from scripts/setup-hooks.sh into a temp project and a
 * stand-in kg: a cli.js that answers as the file KG_STUB names says, counts its starts and keeps its input. Needs bash and jq.
 * Usage: npx tsx scripts/kg-run-behind-test.ts
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { worktreeFormatRefusal, type ProjectInfo } from '../src/project.js';
import { readProjectFormat } from '../src/sync/kg-format.js';
import { writeExe } from './fixtures/exe.js';
import { tempDir } from './fixtures/test-cleanup.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const SETUP = new URL('./setup-hooks.sh', import.meta.url).pathname;
const NEED = 46, HAVE = 29;
const LINE = `This project needs a newer kg (format ${NEED}, this machine has ${HAVE}). Tell the person to run this, then restart Claude Code: curl -fsSL https://raw.githubusercontent.com/maxakak1998/flutter_tools/refs/heads/env/live/knowledge-graph/install.sh | bash`;
const STUB = `#!/usr/bin/env node
const fs = require('fs');
if (process.argv[2] !== '--version') {
  const spec = JSON.parse(fs.readFileSync(process.env.KG_STUB, 'utf-8'));
  fs.appendFileSync(process.env.KG_STUB_STARTS, process.argv.slice(2).join(' ') + '\\n');
  fs.writeFileSync(process.env.KG_STUB_INPUT, fs.readFileSync(0));
  fs.writeSync(1, Buffer.from(spec.out || '', 'base64'));
  fs.writeSync(2, spec.err || '');
  process.exitCode = spec.code || 0;
  if (spec.signal) process.kill(process.pid, spec.signal);
}
`;

const tmp = realpathSync(tempDir('kg-behind-'));
if (spawnSync('jq', ['--version']).status !== 0) { assert(false, 'jq is installed (required by setup-hooks.sh)'); process.exit(1); }
const proj = join(tmp, 'proj');
const config = join(proj, '.knowledge-graph', 'config.json');
mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
const writeNeed = (text: string | null) => { if (text === null) rmSync(config, { force: true }); else writeFileSync(config, text); };
const project = (need: number) => writeNeed(JSON.stringify({ version: 1, project_id: 'kb', project_name: 'kb', kg_format: need }, null, 2) + '\n');
project(NEED);
const inst = spawnSync('bash', [SETUP], { cwd: proj, encoding: 'utf-8' });
assert(inst.status === 0, 'setup: setup-hooks.sh installs the hooks into a temp project', (inst.stderr || inst.stdout).slice(-200));
const wrapper = join(proj, '.claude', 'hooks', 'kg-run.sh');
// run on its own, setup-hooks.sh registers in the local file; that file is a case of its own here (R-2, R-5)
const local = join(proj, '.claude', 'settings.local.json');
rmSync(local, { force: true });

// kg on PATH: a link to a link (the second one relative) to lib/cli.js, as E-1 asks; every case goes through it.
const lib = join(tmp, 'lib'), bin = join(tmp, 'bin'), mid = join(tmp, 'mid'), tools = join(tmp, 'tools');
for (const d of [bin, mid, tools]) mkdirSync(d);
writeExe(join(lib, 'cli.js'), STUB);
symlinkSync('../lib/cli.js', join(mid, 'kg'));
symlinkSync(join(mid, 'kg'), join(bin, 'kg'));
const version = join(lib, 'version.js');
const writeHave = (text: string | null) => { if (text === null) rmSync(version, { force: true }); else writeFileSync(version, text); };
const kgFormat = (n: number) => writeHave(`export const KG_FORMAT = ${n};\n`);
kgFormat(HAVE);
symlinkSync(spawnSync('sh', ['-c', 'command -v jq'], { encoding: 'utf-8' }).stdout.trim(), join(tools, 'jq'));
symlinkSync(process.execPath, join(tools, 'node'));
const starts = join(tmp, 'starts'), seen = join(tmp, 'input'), said = join(tmp, 'answer.json');
const PATH = `${bin}:${tools}:/usr/bin:/bin`;

type Answer = { out?: string | Buffer; err?: string; code?: number; signal?: string };
function run(args: string[], answer: Answer, input = '{}', path = PATH, root = proj) {
  rmSync(starts, { force: true });
  appendFileSync(starts, '');
  rmSync(seen, { force: true });
  // in a file: Linux takes no environment string over 128 KiB, and an answer here is longer
  writeFileSync(said, JSON.stringify({ ...answer, out: Buffer.from(answer.out ?? '').toString('base64') }));
  const env = { PATH: path, HOME: tmp, TMPDIR: tmp, KG_RUN_EXTRA_PATH: '', KG_STUB_STARTS: starts, KG_STUB_INPUT: seen, KG_STUB: said };
  const r = spawnSync('bash', [join(root, '.claude', 'hooks', 'kg-run.sh'), ...args], { cwd: root, env, input, timeout: 30_000 });
  return { code: r.status, out: r.stdout ?? Buffer.alloc(0), err: (r.stderr ?? Buffer.alloc(0)).toString(),
    starts: readFileSync(starts, 'utf-8').split('\n').filter(Boolean).length, input: existsSync(seen) ? readFileSync(seen, 'utf-8') : null };
}
type Run = ReturnType<typeof run>;
const show = (r: Run) => JSON.stringify({ code: r.code, out: r.out.toString().slice(0, 400), err: r.err.slice(0, 200), starts: r.starts });
/** stdout, stderr and exit code are the stand-in's own, byte for byte. */
const same = (r: Run, a: Answer) => r.code === (a.code ?? 0) && r.out.equals(Buffer.from(a.out ?? '')) && r.err === (a.err ?? '');
const context = (r: Run): string | undefined => { try { return JSON.parse(r.out.toString()).hookSpecificOutput.additionalContext; } catch { return undefined; } };

const json = JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'KG START' } }) + '\n';
const unknown: Answer = { out: 'USAGE\n  kg [command]\n', err: 'Unknown command: hook\n', code: 1 };
const postTool = JSON.stringify({ session_id: 'KB1', tool_name: 'mcp__knowledge-graph__issue_list', tool_input: {} });

console.error('\n📋 behind: the session start says it');
let r = run(['prime'], { out: json });
assert(r.code === 0 && context(r) === `${LINE}\n\nKG START` && r.out.toString().trim().split('\n').length === 1, 'R-1 (E-1): the line stands before the text of kg, in one JSON object, through a link to a relative link', show(r));
assert(r.starts === 1, 'R-6: prime starts kg once', show(r));
r = run(['prime'], {});
assert(r.code === 0 && r.out.toString() === `${LINE}\n`, 'R-1: kg prints nothing: the line alone', show(r));
r = run(['prime'], { out: 'plain start text\n' });
assert(r.code === 0 && r.out.toString() === `${LINE}\nplain start text\n`, 'R-1 (E-7): plain text: the line, then the text', show(r));

const localHooks = JSON.stringify({ hooks: { SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'kg prime' }] }] } });
writeFileSync(local, localHooks);
r = run(['prime'], { out: json });
const both = context(r)?.split('\n\n') ?? [];
assert(both.length === 3 && both[0] === LINE && /settings\.local\.json/.test(both[1]) && both[2] === 'KG START', 'R-2: with KG hooks in the local file both lines show, this one first', show(r));
rmSync(local);

console.error('\n📋 behind: a failing prime keeps the line');
const alone = (r: Run, err: string) => r.code === 0 && r.out.toString() === `${LINE}\n` && r.err === err;
r = run(['prime'], { err: 'refused\n', code: 1 });
assert(alone(r, 'refused\n'), 'R-1 (E-9): kg refuses prime with exit 1: the line alone, exit 0', show(r));
r = run(['prime'], { out: json, err: 'boom\n', code: 3 });
assert(alone(r, 'boom\n') && r.starts === 1, 'R-1 (E-9): exit 3 with text on stdout: the line alone, exit 0', show(r));
writeFileSync(local, localHooks);
r = run(['prime'], { out: json, err: 'boom\n', code: 3 });
const failed2 = r.out.toString().trim().split('\n\n');
assert(r.code === 0 && failed2.length === 2 && failed2[0] === LINE && /settings\.local\.json/.test(failed2[1]), 'R-2 (E-9): a failing prime with KG hooks in the local file: both lines of the wrapper, nothing of kg', show(r));
rmSync(local);

r = run(['prime'], { out: ' \n\t\n' });
assert(r.code === 0 && r.out.toString().startsWith(`${LINE}\n`), 'R-1: kg prints only white space: the line still shows', show(r));

console.error('\n📋 behind: a command kg does not have ends quietly');
r = run(['hook', 'post-tool'], unknown, postTool);
assert(r.code === 0 && r.out.length === 0 && r.err === '', 'R-3: unknown command: exit 0, no stdout, no stderr', show(r));
assert(r.starts === 1, 'R-6: a hook command starts kg once', show(r));

console.error('\n📋 behind: every other answer passes');
const bytes: Answer = { out: Buffer.from([0x61, 0x00, 0xff, 0xfe, 0x0a, 0x62]), err: 'a note\n' };
const big = 'x'.repeat(1024 * 1024) + '\n\n';
r = run(['context'], bytes, big);
assert(same(r, bytes), 'R-4: stdout, stderr and exit code byte-equal (NUL and non-UTF-8 bytes)', show(r));
assert(r.input === big, 'R-4: kg gets the whole input', `${r.input?.length} of ${big.length}`);
assert(r.starts === 1, 'R-6: a passed answer starts kg once', show(r));
for (const [name, a] of [
  ['R-4 (E-2): a refusal with exit 2 and its text arrive', { err: 'refused: no\n', code: 2 }],
  ['R-4 (E-3): exit 1 with a JSON object on stdout arrives', { out: '{"a":1}\n', err: 'a note\n', code: 1 }],
  ['R-4 (E-3): exit 3 with line breaks in front of the JSON arrives', { out: '\r\n \t\n{"a":1}\n', err: 'a note\n', code: 3 }],
  ['R-4 (E-4): line breaks at the end of the text stay', { out: 'text\n\n\n' }],
] as Array<[string, Answer]>) {
  r = run(['goal', 'pre-edit'], a);
  assert(same(r, a), name, show(r));
}

console.error('\n📋 behind: a failure without an answer ends quietly');
const quiet = (r: Run) => r.code === 0 && r.out.length === 0 && r.err === '';
const usage = 'Usage: kg goal <set|get|clear|list|bind|pre-edit|on-close|on-anchor> [options]\n';
for (const [name, a] of [
  ['R-3 (E-11): the usage text of kg goal', { err: usage, code: 1 }],
  ['R-3 (E-11): exit 127', { err: 'env: node: No such file or directory\n', code: 127 }],
  ['R-3 (E-3): exit 1, nothing on stdout', { err: 'a note\n', code: 1 }],
  ['R-3 (E-3): exit 3, white space on stdout', { out: ' \r\n\t\n', err: 'a note\n', code: 3 }],
  ['R-3 (E-3): exit 1, plain text on stdout', { out: 'partial\n', err: 'a note\n', code: 1 }],
  ['R-3 (E-3): exit 3, a { later in the text', { out: 'see {"a":1}\n', code: 3 }],
  ['R-3 (E-3): exit 1, more text than a pipe holds', { out: 'é '.repeat(32 * 1024), code: 1 }],
  ['R-3 (E-11): a signal, nothing on stdout', { err: 'a note\n', signal: 'SIGKILL' }],
  ['R-3 (E-11): a signal, plain text on stdout', { out: 'half\n', signal: 'SIGSEGV' }],
] as Array<[string, Answer]>) {
  r = run(['goal', 'stop'], a);
  assert(quiet(r) && r.starts === 1, name, show(r));
}
for (const signal of ['SIGKILL', 'SIGSEGV']) {
  r = run(['goal', 'pre-edit'], { out: '{"a":', err: 'a note\n', signal });
  assert(r.code !== 0 && r.code !== null && r.out.toString() === '{"a":' && r.err === 'a note\n', `R-4: kg dies by ${signal} after JSON on stdout: its own text only, an exit code that is not 0`, show(r));
}

console.error('\n📋 not behind, or a number is missing: as before');
const asBefore = (name: string, path = PATH) => {
  const u = run(['hook', 'post-tool'], unknown, postTool, path);
  const p = run(['prime'], { out: json }, '{}', path);
  assert(same(u, unknown) && same(p, { out: json }) && u.starts === 1 && p.starts === 1, name, `${show(u)} ${show(p)}`);
};
kgFormat(NEED); asBefore('R-5 (E-6): an equal kg: the unknown command and its text stay, prime unchanged');
writeFileSync(local, localHooks);
r = run(['prime'], { out: json });
const warned = context(r)?.split('\n\n') ?? [];
assert(warned.length === 2 && /settings\.local\.json/.test(warned[0]) && warned[1] === 'KG START', 'R-5: an equal kg with KG hooks in the local file: only the line about that file', show(r));
r = run(['prime'], { err: 'refused\n', code: 1 });
assert(r.code === 1 && r.err === 'refused\n', 'R-5 (E-9): not behind, a failing prime keeps its exit code, also with the line about the local file', show(r));
rmSync(local);
kgFormat(NEED + 1); asBefore('R-5: a newer kg');
kgFormat(HAVE);
// the wrapper reads the number as kg does: 0 for kg (readProjectFormat) = as before here
const unread = (name: string, text: string | null) => {
  writeNeed(text);
  assert(readProjectFormat(config) === 0, `${name}: kg reads no number from it either`);
  asBefore(name);
};
unread('R-5 (E-5): config.json is missing', null);
unread('R-5 (E-5): config.json is empty', '');
unread('R-5 (E-5): config.json is not JSON', 'not json\n');
unread('R-5 (E-5): config.json is cut off after kg_format', `{\n  "kg_format": ${NEED},\n`);
unread('R-5 (E-5): config.json has text after its object', `{ "kg_format": ${NEED} }\n}\n`);
unread('R-5 (E-5): config.json has a second JSON value after its object', `{ "kg_format": ${NEED} }\n{}\n`);
unread('R-5 (E-5): config.json has null after its object', `{ "kg_format": ${NEED} }\nnull\n`);
unread('R-5 (E-5): config.json holds an array, no object', `[{ "kg_format": ${NEED} }]\n`);
unread('R-5 (E-5): config.json has no kg_format', '{\n  "version": 1\n}\n');
unread('R-5 (E-5): kg_format is a text, no number', `{ "kg_format": "${NEED}" }\n`);
unread('R-5 (E-5): config.json starts with a byte order mark', `\uFEFF{ "kg_format": ${NEED} }\n`);
unread('R-5 (E-5): config.json ends with a NUL byte', `{ "kg_format": ${NEED} }\0`);
unread('R-5 (E-5): kg_format has a leading zero', `{ "kg_format": 0${NEED} }\n`);
unread('R-5 (E-5): another field is NaN', `{ "kg_format": ${NEED}, "x": NaN }\n`);
writeNeed(`{ "kg_format": ${NEED}.0 }\n`);
r = run(['prime'], {});
assert(readProjectFormat(config) === NEED && r.out.toString() === `${LINE}\n`, 'R-1: a number written with .0 counts, as it does for kg', show(r));
project(NEED);
r = run(['prime'], {});
assert(readProjectFormat(config) === NEED && r.out.toString() === `${LINE}\n`, 'R-1: the number kg reads from a good config.json is the one of the line', show(r));
project(NEED);
writeHave(null); asBefore('R-5 (E-5): version.js is missing');
writeHave('export const OTHER = 1;\n'); asBefore('R-5 (E-5): version.js has no number');
kgFormat(HAVE);
// /usr/bin can hold a jq: a PATH of its own, one folder with links to what the wrapper calls
const noJqTools = join(tmp, 'nojq');
mkdirSync(noJqTools);
for (const t of ['bash', 'cat', 'dirname', 'grep', 'head', 'mktemp', 'readlink', 'rm', 'sed']) {
  symlinkSync(spawnSync('sh', ['-c', `command -v ${t}`], { encoding: 'utf-8' }).stdout.trim(), join(noJqTools, t));
}
symlinkSync(process.execPath, join(noJqTools, 'node'));
const noJq = `${bin}:${noJqTools}`;
assert(spawnSync('bash', ['-c', 'command -v jq'], { cwd: proj, env: { PATH: noJq } }).status === 1, 'R-5 (E-5): the PATH of the next case has no jq');
asBefore('R-5 (E-5): jq is not on the hook PATH', noJq);

console.error('\n📋 behind and mktemp fails');
const stubs = join(tmp, 'stubs'), called = join(tmp, 'mktemp-called');
writeExe(join(stubs, 'mktemp'), `#!/bin/sh\necho x >> '${called}'\nexit 1\n`);
const noTmp = `${stubs}:${PATH}`;
r = run(['prime'], { out: json }, '{}', noTmp);
assert(context(r) === `${LINE}\n\nKG START`, 'R-1 (E-8): prime still shows the line', show(r));
rmSync(called, { force: true });
r = run(['hook', 'post-tool'], unknown, postTool, noTmp);
assert(same(r, unknown) && r.starts === 1, 'R-4 (E-8): an unknown command ends as before, exit 1 and its text', show(r));
assert(existsSync(called), 'R-3 (E-8): the wrapper asked mktemp for its file (the stand-in that fails was in use)');

console.error('\n📋 behind only: node reads the files');
const shim = join(tmp, 'shim'), nodeLog = join(tmp, 'node-log');
writeExe(join(shim, 'node'), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${nodeLog}'\nexec '${process.execPath}' "$@"\n`);
const readers = () => { rmSync(nodeLog, { force: true }); run(['hook', 'post-tool'], {}, postTool, `${shim}:${PATH}`); return readFileSync(nodeLog, 'utf-8').split('\n').filter(l => l === '-e').length; };
project(NEED);
assert(readers() === 1, 'R-6: behind, node reads the number once');
kgFormat(NEED);
assert(readers() === 0, 'R-6: not behind, the wrapper starts no node of its own');
kgFormat(HAVE);

console.error('\n📋 a linked worktree: the higher of two numbers');
const main = join(tmp, 'main'), tree = join(tmp, 'tree');
mkdirSync(main);
const gitEnv = { PATH: process.env.PATH, HOME: tmp, GIT_CONFIG_NOSYSTEM: '1' };
const git = (...a: string[]) => spawnSync('git', ['-C', main, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { encoding: 'utf-8', env: gitEnv });
git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'start');
assert(git('worktree', 'add', '-q', tree).status === 0, 'setup: git worktree add');
mkdirSync(join(tree, '.claude', 'hooks'), { recursive: true });
for (const f of ['kg-run.sh', 'kg-lib.sh']) copyFileSync(join(proj, '.claude', 'hooks', f), join(tree, '.claude', 'hooks', f));
const num = (n: number) => `{ "kg_format": ${n} }\n`;
const put = (dir: string, text: string | null) => {
  const f = join(dir, '.knowledge-graph', 'config.json');
  mkdirSync(join(dir, '.knowledge-graph'), { recursive: true });
  if (text === null) rmSync(f, { force: true }); else writeFileSync(f, text);
};
const lineFor = (n: number) => LINE.replace(`format ${NEED},`, `format ${n},`);
const inTree = (args: string[], a: Answer) => run(args, a, args[0] === 'hook' ? postTool : '{}', PATH, tree);
const behindBy = (name: string, mine: string | null, theirs: string | null, need: number) => {
  put(tree, mine); put(main, theirs);
  const p = inTree(['prime'], { err: 'refused\n', code: 1 });
  const u = inTree(['hook', 'post-tool'], unknown);
  assert(p.code === 0 && p.out.toString() === `${lineFor(need)}\n` && u.code === 0 && u.out.length === 0 && u.err === '', name, `${show(p)} ${show(u)}`);
};
const today = (name: string, mine: string | null, theirs: string | null) => {
  put(tree, mine); put(main, theirs);
  const p = inTree(['prime'], { out: json });
  const u = inTree(['hook', 'post-tool'], unknown);
  assert(same(p, { out: json }) && same(u, unknown), name, `${show(p)} ${show(u)}`);
};
behindBy('R-1 R-3 (E-10): only the main checkout is higher, the worktree is older than kg', num(20), num(46), 46);
behindBy('R-1 (E-10): only the main checkout is higher, the worktree equals kg', num(HAVE), num(46), 46);
behindBy('R-1 (E-10): only the worktree is higher, the main checkout is older than kg', num(46), num(20), 46);
behindBy('R-1 (E-10): only the worktree is higher, the main checkout equals kg', num(46), num(HAVE), 46);
behindBy('R-1 (E-10): both higher, the main checkout more', num(40), num(46), 46);
behindBy('R-1 (E-10): both higher, the worktree more', num(46), num(40), 46);
today('R-5 (E-10): neither is higher', num(20), num(HAVE));
behindBy('R-1 (E-10): the main checkout has no config.json', num(46), null, 46);
behindBy('R-1 (E-10): the main checkout cannot be read', num(46), 'not json\n', 46);
behindBy('R-1 (E-10): the main checkout has no number', num(46), '{}\n', 46);
behindBy('R-1 (E-10): the main checkout starts with a byte order mark', num(46), `\uFEFF${num(60)}`, 46);
today('R-5 (E-10): an old worktree, the main checkout starts with a byte order mark', num(20), `\uFEFF${num(46)}`);
behindBy('R-1 (E-10): the worktree has no number, the main checkout decides', '{}\n', num(46), 46);
today('R-5 (E-10): the worktree has no config.json', null, num(46));
today('R-5 (E-10): the worktree config is not JSON', 'not json\n', num(46));
today('R-5 (E-10): the worktree config is an array', `[${num(20)}]`, num(46));
today('R-5 (E-10): the worktree config starts with a byte order mark', `\uFEFF${num(20)}`, num(46));

console.error('\n📋 a linked worktree: an old kg refuses every command before it looks at it');
put(tree, num(20)); put(main, num(46));
const refusal = `${worktreeFormatRefusal({ mainCheckout: main, config: { kg_format: 999 } } as ProjectInfo)}\n`;
assert(refusal.includes('holds kg_format 999'), 'setup: the line comes from worktreeFormatRefusal', refusal);
const refused: Answer = { err: refusal, code: 1 };
for (const args of [['hook', 'post-tool'], ['goal', 'pre-edit']]) {
  r = inTree(args, refused);
  assert(r.code === 0 && r.out.length === 0 && r.err === '' && r.starts === 1, `R-3 (E-11): ${args.join(' ')}: the refusal of a linked worktree ends quietly`, show(r));
}
for (const [name, a] of [
  ['the same line with exit code 2 passes', { err: refusal, code: 2 }],
  ['the same line with JSON on stdout passes', { out: '{"a":1}\n', err: refusal, code: 1 }],
] as Array<[string, Answer]>) {
  r = inTree(['goal', 'pre-edit'], a);
  assert(same(r, a), `R-4 (E-11): ${name}`, show(r));
}
r = run(['goal', 'pre-edit'], refused, '{}', noTmp, tree);
assert(same(r, refused), 'R-4 (E-11): mktemp fails: the refusal arrives as it is', show(r));
put(main, num(HAVE));
r = inTree(['goal', 'pre-edit'], refused);
assert(same(r, refused), 'R-5 (E-11): kg is not behind: the same answer passes', show(r));

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
