#!/usr/bin/env npx tsx
/**
 * scripts/run-suite-parallel.sh marks failures: three scratch test files (one passes, one fails only on its first
 * run, one always fails) must come out PASS, FLAKY and REAL with exit 1; a second run with only the passing and the
 * flaky file exits 0. KG_SUITE_SKIP cases (a listed file is skipped with a SKIP line, bad lines exit 2) run on a scratch copy of the runner.
 * Also: a path of 300+ characters and a folder with a space run (BSD xargs -I stops at 255 bytes); a pool that starts nothing gives
 * `NOT RUN <name>` per given file and exit 2; `realBlock` reads only the block of one REAL line, in both orders; `buildCalls` scans
 * every scripts/*-test.ts for a call that starts `npm run build`; CLAUDE.md and docs/testing.md name NOT RUN and exit 2;
 * an all-skipped list prints `no test files to run` and exits 2 (also named in both docs).
 * It sets KG_SUITE_SKIP_BUILD=1: the runner's build would delete dist/ under other test files of a parallel run.
 */
import { mkdirSync, copyFileSync, writeFileSync, rmSync, existsSync, realpathSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { spawn, spawnSync } from 'child_process';
import { writeExe } from './fixtures/exe.js';
import { tempDir } from './fixtures/test-cleanup.js';


// R-2: a test file must not start `npm run build` itself (it deletes dist/ under the other files of the pool).
// buildCalls(folder) returns "<file>:<line>" for each process call that runs the build in a `*-test.ts` file of the folder.
// Comments are blanked first, keeping line breaks: each `/* ... */` block that starts as the first text of a line (through the
// line holding `*/`; a `/*` inside a string such as 'scripts/*-test.ts' is not a comment) and each line starting with `//`.
const CALLERS = '(?:spawn|spawnSync|exec|execSync|execFile|execFileSync)';
const BUILD_CALLS = [
  new RegExp(`\\b${CALLERS}\\(\\s*['"\`][^'"\`]*npm run build`, 'g'),
  new RegExp(`\\b${CALLERS}\\(\\s*['"]npm['"]\\s*,\\s*\\[\\s*['"]run['"]\\s*,\\s*['"]build['"]`, 'g'),
];
function blankComments(text: string): string {
  let inBlock = false;
  return text.split('\n').map(l => {
    const t = l.trimStart();
    if (inBlock) { if (t.includes('*/')) inBlock = false; return ''; }
    if (t.startsWith('/*')) { inBlock = !t.includes('*/'); return ''; }
    return t.startsWith('//') ? '' : l;
  }).join('\n');
}
function buildCalls(folder: string): string[] {
  const hits: Array<[string, number]> = [];
  for (const f of readdirSync(folder).filter(n => n.endsWith('-test.ts')).sort()) {
    const text = blankComments(readFileSync(join(folder, f), 'utf-8'));
    for (const re of BUILD_CALLS) for (const m of text.matchAll(re)) hits.push([f, text.slice(0, m.index).split('\n').length]);
  }
  return hits.map(([f, n]) => `${f}:${n}`).sort();
}

// R-3 / R-4: the indented lines right after one REAL line, up to the first line that is not indented.
function realBlock(lines: string[], realLine: string): string[] {
  const i = lines.findIndex(l => l === realLine);
  if (i < 0) return [];
  const rest = lines.slice(i + 1);
  const end = rest.findIndex(l => !l.startsWith('    '));
  return end < 0 ? rest : rest.slice(0, end);
}

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const runner = join(import.meta.dirname, 'run-suite-parallel.sh');
const dir = realpathSync(tempDir('kg-suite-test-'));
const LOGS = tempDir('kg-suite-test-logs-'); // each inner runner keeps its logs folder in TMPDIR: one that goes away with this test
const marker = join(dir, 'flaky.marker');
const file = (name: string, body: string) => { const p = join(dir, name); writeFileSync(p, body); return p; };
const pass = file('ok-test.ts', "console.error('📊 Results: 3 passed, 0 failed');\n");
const flaky = file('flaky-test.ts', `import { existsSync, writeFileSync } from 'fs';
const marker = ${JSON.stringify(marker)};
if (!existsSync(marker)) { writeFileSync(marker, 'x'); console.error('📊 Results: 1 passed, 1 failed'); process.exit(1); }
console.error('📊 Results: 2 passed, 0 failed');
`);
const real = file('real-test.ts', "console.error('📊 Results: 0 passed, 1 failed');\nprocess.exit(1);\n");
const run = (files: string[], extra: Record<string, string> = {}) => { const r = spawnSync('bash', [runner, ...files], { encoding: 'utf-8', env: { ...process.env, TMPDIR: LOGS, KG_SUITE_SKIP_BUILD: '1', ...extra } }); return { status: r.status, out: r.stdout + r.stderr }; };

try {
  const a = run([pass, flaky, real]);
  assert(a.status === 1, 'three files, one real failure: exit 1', `${a.status}\n${a.out}`);
  assert(!/^NOT RUN /m.test(a.out), 'R-7 / E-2: every file ran, so no NOT RUN line (a real failure exits 1, not 2)', a.out);
  assert(/^logs: \S+/m.test(a.out), 'the log folder is printed');
  assert(new RegExp(`^PASS ${pass} \\d+s 3/0$`, 'm').test(a.out), 'the passing file is PASS with its counts', a.out);
  assert(new RegExp(`^FAIL ${flaky} \\d+s 1/1$`, 'm').test(a.out) && new RegExp(`^FLAKY ${flaky}$`, 'm').test(a.out), 'the first-run failure is FAIL, then FLAKY', a.out);
  assert(new RegExp(`^FAIL ${real} \\d+s 0/1$`, 'm').test(a.out) && new RegExp(`^REAL ${real}$`, 'm').test(a.out), 'the always-failing file is FAIL, then REAL', a.out);
  assert(!new RegExp(`^(FLAKY|REAL) ${pass}$`, 'm').test(a.out), 'the passing file is never re-run');

  // R-6 / E-7 / E-8 (evidence-flow): after a REAL line the last 80 lines of that file's re-run log, each indented by 4 spaces; none after FLAKY
  const long = file('long-real-test.ts', "for (let i = 1; i <= 100; i++) console.error(`long-line-${i}`);\nconsole.error('📊 Results: 0 passed, 1 failed');\nprocess.exit(1);\n");
  rmSync(marker, { force: true });
  const f2 = run([pass, flaky, real, long]);
  const lines2 = f2.out.split('\n');
  const iReal = lines2.findIndex(l => l === `REAL ${real}`);
  const iLongReal = lines2.findIndex(l => l === `REAL ${long}`);
  const iFlaky = lines2.findIndex(l => l === `FLAKY ${flaky}`);
  assert(iReal >= 0 && lines2[iReal + 1] === '    📊 Results: 0 passed, 1 failed', 'R-6: the REAL line is followed by the file\'s own re-run log, indented by 4 spaces', lines2.slice(iReal, iReal + 3).join(' | '));
  const block = realBlock(lines2, `REAL ${long}`);
  assert(iLongReal >= 0 && block[0] === '    long-line-22' && block.length === 80 && block[78] === '    long-line-100', 'R-6: only the last 80 lines follow a REAL line (E-7)', `${block.length} ${block[0]} ${block[block.length - 1]}`);
  assert(iFlaky >= 0 && !lines2[iFlaky + 1].startsWith('    '), 'E-8: a FLAKY file prints only its line', lines2.slice(iFlaky, iFlaky + 2).join(' | '));


  // R-4: two REAL blocks written out in both orders; the runner's re-run order is the order the first runs finished
  const blockOf = (n: number, from: number) => Array.from({ length: n }, (_, k) => `    line-${from + k}`);
  const longBlock = blockOf(80, 21);
  const oneBlock = ['    only-line'];
  const longFirst = ['PASS a', 'REAL long', ...longBlock, 'REAL real', ...oneBlock, 'WALL 3s'];
  const realFirst = ['PASS a', 'REAL real', ...oneBlock, 'REAL long', ...longBlock, 'WALL 3s'];
  const oldSlice = (lines: string[], realLine: string) => lines.slice(lines.findIndex(l => l === realLine) + 1).filter(l => l.startsWith('    '));   // the check before this change
  assert(oldSlice(longFirst, 'REAL long').length === 81, 'R-4: the old slice returns 81 lines on the long-first output (the fault realBlock fixes)', String(oldSlice(longFirst, 'REAL long').length));
  for (const [name, out] of [['long first', longFirst], ['short first', realFirst]] as const) {
    assert(JSON.stringify(realBlock(out, 'REAL long')) === JSON.stringify(longBlock), `R-4: realBlock of the long file, ${name}`, String(realBlock(out, 'REAL long').length));
    assert(JSON.stringify(realBlock(out, 'REAL real')) === JSON.stringify(oneBlock), `R-4: realBlock of the short file, ${name}`, String(realBlock(out, 'REAL real').length));
  }

  // R-5 / E-1: an absolute path of 300+ characters and a folder with a space both run (BSD xargs -I stops at 255 bytes per argument)
  const deep = join(dir, 'a'.repeat(200), 'b'.repeat(200));
  mkdirSync(deep, { recursive: true });
  const deepTest = join(deep, 'deep-test.ts');
  writeFileSync(deepTest, "console.error('📊 Results: 3 passed, 0 failed');\n");
  const spaced = join(dir, 'with space');
  mkdirSync(spaced);
  const spacedTest = join(spaced, 'spaced-test.ts');
  writeFileSync(spacedTest, "console.error('📊 Results: 2 passed, 0 failed');\n");
  assert(deepTest.length >= 300, 'R-5: the long path is at least 300 characters', String(deepTest.length));
  const lp = run([deepTest, spacedTest]);
  assert(lp.status === 0 && new RegExp(`^PASS ${deepTest} \\d+s 3/0$`, 'm').test(lp.out), 'R-5: a 300-character path runs and is PASS', `${lp.status}\n${lp.out}`);
  assert(new RegExp(`^PASS ${spacedTest} \\d+s 2/0$`, 'm').test(lp.out), 'E-1: a folder with a space runs and its PASS line shows the path whole', lp.out);
  assert(!/^NOT RUN /m.test(lp.out), 'R-7: both ran, no NOT RUN line', lp.out);

  // R-6: with a pool that starts nothing (a stand-in xargs first on PATH), each given file gets NOT RUN in the given order, exit 2
  const fakeBin = join(dir, 'fakebin');
  mkdirSync(fakeBin);
  writeExe(join(fakeBin, 'xargs'), '#!/bin/sh\ncat >/dev/null\nexit 1\n');
  const nr = run([pass, real], { PATH: `${fakeBin}:${process.env.PATH}` });
  const iNr1 = nr.out.split('\n').indexOf(`NOT RUN ${pass}`);
  const iNr2 = nr.out.split('\n').indexOf(`NOT RUN ${real}`);
  assert(nr.status === 2, 'R-6: a pool that ran nothing exits 2', `${nr.status}\n${nr.out}`);
  assert(iNr1 >= 0 && iNr2 > iNr1, 'R-6: a NOT RUN line per given file, in the given order', nr.out);
  assert(!/^(PASS|FAIL) /m.test(nr.out) && /^WALL \d+s$/m.test(nr.out), 'R-6: no PASS or FAIL line, and the WALL line still prints', nr.out);

  // R-6: NOT RUN lines come before any FLAKY or REAL line: a pool that starts only the first entry (the stand-in passes one entry to the real xargs),
  // the first file fails twice (FAIL, REAL) and the second never runs. The stand-in is a bash script: dash drops the exported function run_one
  // (its name BASH_FUNC_run_one%% is not a valid identifier), so a #!/bin/sh stand-in would run nothing on Ubuntu.
  writeExe(join(fakeBin, 'xargs'), '#!/bin/bash\ntr "\\0" "\\n" | head -n 1 | tr "\\n" "\\0" | /usr/bin/xargs "$@"\n');
  const mixed = run([real, pass], { PATH: `${fakeBin}:${process.env.PATH}` });
  const mixedLines = mixed.out.split('\n');
  const iMixNr = mixedLines.indexOf(`NOT RUN ${pass}`);
  const iMixReal = mixedLines.indexOf(`REAL ${real}`);
  assert(mixed.status === 2 && /^FAIL /m.test(mixed.out), 'R-6: one file failed, one did not run: exit 2 (wins over 1)', `${mixed.status}\n${mixed.out}`);
  assert(iMixNr >= 0 && iMixReal > iMixNr && !mixedLines.includes(`NOT RUN ${real}`), 'R-6: the NOT RUN line comes before the REAL line, and only the file that did not run is named', mixed.out);

  // the flaky file must fail its first run again
  rmSync(marker, { force: true });
  assert(!existsSync(marker), 'the flaky marker is reset between the runs');
  const b = run([pass, flaky]);
  assert(b.status === 0, 'only the passing and the flaky file: exit 0', `${b.status}\n${b.out}`);
  assert(new RegExp(`^FLAKY ${flaky}$`, 'm').test(b.out) && !/^REAL /m.test(b.out), 'the flaky file is FLAKY and nothing is REAL', b.out);
  assert(/^WALL \d+s$/m.test(b.out) && !/^OVER /m.test(b.out), 'the wall time is printed; no limit, no OVER line', b.out);

  const c = run([pass], { KG_SUITE_MAX_WALL: '0' });
  assert(c.status === 1 && /^OVER \d+s >= 0s$/m.test(c.out), 'KG_SUITE_MAX_WALL reached: OVER line and exit 1', `${c.status}\n${c.out}`);
  const d = run([pass], { KG_SUITE_MAX_WALL: '600' });
  assert(d.status === 0 && !/^OVER /m.test(d.out), 'KG_SUITE_MAX_WALL not reached: exit 0', `${d.status}\n${d.out}`);

  // KG_SUITE_SKIP: a committed skip list; the runner reads it only with no file arguments, from scripts/*-test.ts of its own folder,
  // so these cases copy the runner into a scratch package (scripts/ + its own test files) and run it there.
  const pkg = join(dir, 'pkg');
  mkdirSync(join(pkg, 'scripts'), { recursive: true });
  const pkgRunner = join(pkg, 'scripts', 'run-suite-parallel.sh');
  copyFileSync(runner, pkgRunner);
  const mark = (n: string) => join(dir, `ran-${n}`);
  const pkgTest = (n: string) => writeFileSync(join(pkg, 'scripts', `${n}-test.ts`), `import { writeFileSync } from 'fs';\nwriteFileSync(${JSON.stringify(mark(n))}, 'x');\nconsole.error('📊 Results: 1 passed, 0 failed');\n`);
  ['alpha', 'beta', 'gamma'].forEach(pkgTest);
  const reset = () => ['alpha', 'beta', 'gamma'].forEach(n => rmSync(mark(n), { force: true }));
  const list = (body: string) => { const p = join(dir, 'skip.txt'); writeFileSync(p, body); return p; };
  const runPkg = (extra: Record<string, string>, args: string[] = []) => { const r = spawnSync('bash', [pkgRunner, ...args], { encoding: 'utf-8', env: { ...process.env, TMPDIR: LOGS, KG_SUITE_SKIP: '', KG_SUITE_SKIP_BUILD: '1', ...extra } }); return { status: r.status, out: r.stdout + r.stderr }; };   // KG_SUITE_SKIP: '' so a list in the caller's env (CI sets one) never leaks in

  reset();
  const e = runPkg({});
  assert(e.status === 0 && existsSync(mark('alpha')) && existsSync(mark('beta')) && existsSync(mark('gamma')) && !/^SKIP /m.test(e.out), 'without KG_SUITE_SKIP every file runs, no SKIP line', `${e.status}\n${e.out}`);

  reset();
  const f = runPkg({ KG_SUITE_SKIP: list('# header\n\nscripts/beta-test.ts needs a real Ollama with bge-m3\n') });
  assert(f.status === 0 && /^SKIP scripts\/beta-test\.ts needs a real Ollama with bge-m3$/m.test(f.out), 'a listed file gets a SKIP line with its reason', `${f.status}\n${f.out}`);
  assert(!existsSync(mark('beta')) && existsSync(mark('alpha')) && existsSync(mark('gamma')), 'the listed file is not run, the unlisted files are', f.out);
  assert(!/^NOT RUN /m.test(f.out), 'R-7 / E-3: a skipped file gets no NOT RUN line', f.out);
  assert(f.out.indexOf('SKIP ') < f.out.indexOf('PASS '), 'the SKIP lines come before any test result', f.out);
  assert(!/^(PASS|FAIL) scripts\/beta-test\.ts/m.test(f.out), 'no PASS or FAIL line for the skipped file', f.out);

  reset();
  const g = runPkg({ KG_SUITE_SKIP: list('scripts/beta-test.ts\n') });
  assert(g.status === 2 && /scripts\/beta-test\.ts/.test(g.out) && /reason/i.test(g.out) && !existsSync(mark('alpha')), 'a line without a reason: exit 2 naming it, nothing runs', `${g.status}\n${g.out}`);

  reset();
  const h = runPkg({ KG_SUITE_SKIP: list('scripts/gone-test.ts was deleted\n') });
  assert(h.status === 2 && /scripts\/gone-test\.ts/.test(h.out) && /exist|missing|not found/i.test(h.out) && !existsSync(mark('alpha')), 'a line naming a missing file: exit 2 naming it, nothing runs', `${h.status}\n${h.out}`);

  reset();
  const i = runPkg({ KG_SUITE_SKIP: list('scripts/alpha-test.ts skipped\n') }, [join(pkg, 'scripts', 'beta-test.ts')]);
  assert(i.status === 0 && existsSync(mark('beta')) && !/^SKIP /m.test(i.out), 'with file arguments the skip list is ignored', `${i.status}\n${i.out}`);

  // R-1 / E-2: a skip list that leaves no file: `no test files to run`, no build, no logs line, exit 2; one file left runs as usual
  reset();
  const allSkipped = runPkg({ KG_SUITE_SKIP: list('scripts/alpha-test.ts s\nscripts/beta-test.ts s\nscripts/gamma-test.ts s\n') });
  assert(allSkipped.status === 2 && /^no test files to run$/m.test(allSkipped.out), 'R-1: every file skipped: `no test files to run` and exit 2', `${allSkipped.status}\n${allSkipped.out}`);
  assert(!/^(logs: |PASS |FAIL |WALL )/m.test(allSkipped.out) && !existsSync(mark('alpha')), 'R-1: no logs, PASS, FAIL or WALL line, nothing ran', allSkipped.out);
  reset();
  const oneLeft = runPkg({ KG_SUITE_SKIP: list('scripts/alpha-test.ts s\nscripts/beta-test.ts s\n') });
  assert(oneLeft.status === 0 && existsSync(mark('gamma')) && !/no test files to run/.test(oneLeft.out), 'E-2: one file left runs as today, no `no test files to run` line', `${oneLeft.status}\n${oneLeft.out}`);
  assert(!/no test files to run/.test(e.out), 'E-1: without a skip list the line never prints', e.out);

  // R-2 / E-4: the build-call scan, on samples written from pieces so this file holds no matching call itself
  const NPM = 'np' + 'm';
  const BUILD = 'bui' + 'ld';
  const scanDir = join(dir, 'scan');
  mkdirSync(scanDir);
  const sample = (n: string, body: string) => writeFileSync(join(scanDir, n), body);
  sample('split-test.ts', `import { spawnSync } from 'child_process';\nspawnSync('${NPM}',\n  ['run', '${BUILD}'], { cwd: '.' });\n`);
  sample('exec-test.ts', `import { execSync } from 'child_process';\n\nexecSync('${NPM} run ${BUILD}');\n`);
  sample('message-test.ts', `console.error('dist/cli.js is missing: run ${NPM} run ${BUILD}');\n`);
  sample('comments-test.ts', `// execSync('${NPM} run ${BUILD}')\n/* spawnSync('${NPM}', ['run', '${BUILD}']) */\n/*\n * execSync('${NPM} run ${BUILD}');\n */\nconst x = 1;\n`);
  sample('string-test.ts', `const g = 'scripts/*-test.ts';\nexecSync('${NPM} run ${BUILD}');\n`);
  assert(JSON.stringify(buildCalls(scanDir)) === JSON.stringify(['exec-test.ts:3', 'split-test.ts:2', 'string-test.ts:2']),
    'R-2: the scan names the split call, the one-line call and the call after a /* in a string; not the message or the comments', JSON.stringify(buildCalls(scanDir)));
  assert(buildCalls(import.meta.dirname).length === 0, 'R-2 / E-4: no test file of scripts/ starts a build', JSON.stringify(buildCalls(import.meta.dirname)));

  // R-8 / E-1 / E-2 / E-3 (test-load): a file that leaves a folder or a process behind gets a LEFTOVER line, is cleaned up, and fails the run.
  // The child is a Node process: macOS hides the environment of Apple's own binaries (`sleep`), so only a process that is not one can carry the marker.
  // Each scratch file records what it makes in a side file (`dir <path>`, `pid <n>`), so this test can check the folder and the child are gone.
  const leaks = join(dir, 'leaks');
  mkdirSync(leaks);
  const rec = (n: string): string => join(leaks, `${n}.rec`);
  const recs = (n: string, kind: string): string[] => (existsSync(rec(n)) ? readFileSync(rec(n), 'utf-8').split('\n').filter(l => l.startsWith(`${kind} `)).map(l => l.slice(kind.length + 1)) : []);
  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const head = (n: string): string => `import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'fs';\nimport { spawn } from 'child_process';\nimport { tmpdir } from 'os';\nimport { join } from 'path';\nconst REC = ${JSON.stringify(rec(n))};\nconst wait = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };\nconst mk = (): string => { const d = mkdtempSync(join(tmpdir(), 'kg-leak-')); appendFileSync(REC, 'dir ' + d + '\\n'); return d; };\nconst kid = (): void => { const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 61000)'], { detached: true, stdio: 'ignore' }); c.unref(); appendFileSync(REC, 'pid ' + c.pid + '\\n'); };\n`;
  const ok = "console.error('📊 Results: 1 passed, 0 failed');\n";
  const leakDir = file('leak-dir-test.ts', head('dir') + 'mk();\n' + ok);
  const leakKid = file('leak-kid-test.ts', head('kid') + 'kid();\n' + ok);
  const clean = file('leak-none-test.ts', head('none') + 'rmSync(mk(), { recursive: true });\n' + ok);
  const killSelf = file('leak-kill-test.ts', head('kill') + "mk();\nkid();\nprocess.kill(process.pid, 'SIGKILL');\n");
  // two files that run at the same time, each leaves one marked child and waits until the other one has its child too
  const twin = (me: string, other: string): string => file(`leak-${me}-test.ts`, head(me) + `kid();\nfor (let i = 0; i < 400 && !(existsSync(${JSON.stringify(rec(other))}) && require('fs').readFileSync(${JSON.stringify(rec(other))}, 'utf-8').includes('pid ')); i++) wait(50);\n` + ok);
  const twinA = twin('twa', 'twb');
  const twinB = twin('twb', 'twa');
  const lines = (out: string, f: string): string[] => out.split('\n').filter(l => l.startsWith(`LEFTOVER ${f} `));

  const lo = run([leakDir]);
  assert(lines(lo.out, leakDir).length >= 1 && /^LEFTOVER \S+ 1 folders, 0 processes/m.test(lines(lo.out, leakDir)[0] ?? ''), 'R-8: a file that leaves a folder: a LEFTOVER line with 1 folder and 0 processes', lo.out);
  assert(lo.status === 1, 'R-8: a LEFTOVER line fails the run: exit 1', `${lo.status}\n${lo.out}`);
  assert(recs('dir', 'dir').length >= 1 && recs('dir', 'dir').every(d => !existsSync(d)), 'R-8: the leftover folder is removed', recs('dir', 'dir').join(' '));

  const lk = run([leakKid]);
  assert(/^LEFTOVER \S+ 0 folders, 1 processes: \d+:node/m.test(lines(lk.out, leakKid)[0] ?? ''), 'R-8: a file that leaves a sleeping Node child: a LEFTOVER line with 0 folders and 1 process named by pid and command', lk.out);
  assert(lk.status === 1 && recs('kid', 'pid').length >= 1 && recs('kid', 'pid').every(p => !alive(Number(p))), 'R-8: the child is stopped when the runner ends, exit 1', `${lk.status} ${recs('kid', 'pid').join(' ')}`);

  const cl = run([clean]);
  assert(lines(cl.out, clean).length === 0 && cl.status === 0, 'E-3: a file that removes its own folder before exit gives no LEFTOVER line, exit 0', `${cl.status}\n${cl.out}`);

  const ks = run([killSelf]);
  assert(lines(ks.out, killSelf).length >= 1 && ks.status === 1, 'E-1: a file killed by SIGKILL (no handler runs): the count still finds its folder and child', `${ks.status}\n${ks.out}`);
  assert(recs('kill', 'dir').length >= 1 && recs('kill', 'dir').every(d => !existsSync(d)) && recs('kill', 'pid').length >= 1 && recs('kill', 'pid').every(p => !alive(Number(p))), 'E-1: and removes the folder and stops the child', `${recs('kill', 'dir').join(' ')} ${recs('kill', 'pid').join(' ')}`);

  const tw = run([twinA, twinB]);
  const la = lines(tw.out, twinA).join(' ');
  const lb = lines(tw.out, twinB).join(' ');
  const [pa] = recs('twa', 'pid');
  const [pb] = recs('twb', 'pid');
  assert(!!pa && !!pb && la.includes(`${pa}:`) && !la.includes(`${pb}:`) && lb.includes(`${pb}:`) && !lb.includes(`${pa}:`), 'E-2: two files leave a marked child at the same time: each LEFTOVER line names only its own child', `${la} || ${lb}`);
  assert(recs('twa', 'pid').concat(recs('twb', 'pid')).every(p => !alive(Number(p))), 'E-2: both children are stopped', tw.out);

  // E-2 across runners: two runner instances run a file of the SAME name at the same time (two helpers, or two people's suites on one machine).
  // The one that ends first must not stop the other one's child: the marker holds the runner's own id as well as the file name.
  const shared = file('leak-shared-test.ts', head('shr') + `const role = process.env.SHARED_ROLE;
if (role === 'holder') {
  kid();
  const [pid] = require('fs').readFileSync(REC, 'utf-8').split('\\n').filter((l: string) => l.startsWith('pid ')).map((l: string) => l.slice(4));
  for (let i = 0; i < 1200 && !existsSync(${JSON.stringify(join(leaks, 'shr.release'))}); i++) wait(50);
  try { process.kill(Number(pid), 'SIGKILL'); } catch { /* gone: the check of the test says so */ }
} else {
  for (let i = 0; i < 1200 && !(existsSync(REC) && require('fs').readFileSync(REC, 'utf-8').includes('pid ')); i++) wait(50);
}
` + ok);
  const start = (role: string) => spawn('bash', [runner, shared], { env: { ...process.env, TMPDIR: LOGS, KG_SUITE_SKIP_BUILD: '1', SHARED_ROLE: role }, stdio: ['ignore', 'pipe', 'pipe'] });
  const holder = start('holder');
  let holderOut = '';
  holder.stdout.on('data', c => { holderOut += c; }); holder.stderr.on('data', c => { holderOut += c; });
  const holderDone = new Promise<number | null>(r => holder.on('close', code => r(code)));
  const quick = start('quick');
  let quickOut = '';
  quick.stdout.on('data', c => { quickOut += c; }); quick.stderr.on('data', c => { quickOut += c; });
  await new Promise<void>(r => quick.on('close', () => r()));
  const [holderPid] = recs('shr', 'pid');
  assert(!!holderPid && alive(Number(holderPid)), 'E-2: a runner that ends first does not stop the child of another runner\'s file of the same name', `pid ${holderPid}; quick runner said: ${quickOut}`);
  assert(lines(quickOut, shared).length === 0, 'E-2: and prints no LEFTOVER line for it', quickOut);
  writeFileSync(join(leaks, 'shr.release'), 'x');
  const holderCode = await holderDone;
  assert(holderCode === 0 && lines(holderOut, shared).length === 0, 'E-2: the holder\'s own run ends clean after it stops its child', `${holderCode}\n${holderOut}`);
  if (holderPid && alive(Number(holderPid))) process.kill(Number(holderPid), 'SIGKILL');

  // R-8: the docs name the NOT RUN line, exit 2 and the re-run order of the parallel runner
  for (const doc of ['CLAUDE.md', 'docs/testing.md']) {
    const text = readFileSync(join(import.meta.dirname, '..', doc), 'utf-8');
    assert(text.includes('`NOT RUN <name>`') && /`NOT RUN <name>`[^.]*exits 2/.test(text) && /order (their|the) first runs finished/.test(text), `R-8: ${doc} names NOT RUN, exit 2 and the re-run order`);
    assert(/`no test files to run`[^.]*exit(s)? 2/.test(text), `R-2: ${doc} names \`no test files to run\` with exit 2`);
  }
} finally { rmSync(dir, { recursive: true, force: true }); }

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
