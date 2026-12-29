#!/usr/bin/env npx tsx
/**
 * The holes of the gate hook found in dogfood 9 (bead knowle-ykedcho).
 *   Part A: brackets in the parser (pure). R-1, R-2, E-1 to E-3.
 *   Part B: S3 on a bracketed push in a real linked worktree. R-3.
 *   Part C: a gate skip is recorded on the packet and the measure of the branch it skips. R-4.
 *   Part D: the ready record is written by a mark-ready the hook lets through, never by an export. R-5, R-6, R-7.
 *   Part E: the S3 line and the two skills name the way out. R-9, R-10.
 *   Part F: an old branch without the change-flow section gets a way out that works. R-11, E-7.
 *   Part G: where a text given with `<<<` or `<<` ends, with a table bash itself runs (bead knowle-86grcro). R-1 to R-5.
 * Every check line starts with its R or E id.
 */
import { analyzeCommand } from '../src/pr/hook-commands.js';
import { join } from 'path';
import { writeFileSync, readFileSync, mkdirSync, mkdtempSync, rmSync, chmodSync, statSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { writeExe } from './fixtures/exe.js';
const ROOT = new URL('..', import.meta.url).pathname;
import { makeGoodPacketCopy, withRefs } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { hookDecision } from '../src/pr/gate.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { runExport } from '../src/pr/export.js';
import { makePrProject } from './fixtures/pr-fixture.js';
import { primeBlock } from '../src/pr/status.js';

let failed = 0;
function check(cond: boolean, name: string, detail?: string): void {
  if (cond) console.error(`  ✅ ${name}`);
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const acts = (c: string) => analyzeCommand(c).actions;
const show = (c: string) => JSON.stringify(analyzeCommand(c));

function partA(): void {
  console.error('\n📋 Part A: brackets in the parser');
  const one = (c: string, kind: string) => { const a = acts(c); return a.length === 1 && a[0].kind === kind ? a[0] : null; };
  let a = one('(cd wt && git push)', 'push');
  check(!!a && a.dir === 'wt', 'R-1: (cd wt && git push) is one push in wt', show('(cd wt && git push)'));
  a = one('(cd wt && git push origin x)', 'push');
  check(!!a && a.dir === 'wt' && a.refspecs.length === 1 && a.refspecs[0].src === 'x', 'R-1: (cd wt && git push origin x) pushes branch x', show('(cd wt && git push origin x)'));
  a = one('(cd wt && gh pr ready 5)', 'ready');
  check(!!a && a.changeRef === '5', 'R-1: (cd wt && gh pr ready 5) is mark-ready of 5', show('(cd wt && gh pr ready 5)'));
  a = one('(cd wt && (cd sub && git push))', 'push');
  check(!!a && a.dir === 'wt/sub', 'R-1: nested brackets push in wt/sub', show('(cd wt && (cd sub && git push))'));
  for (const c of ['if (git push); then echo x; fi', '! (git push)', 'while (git push); do echo; done']) {
    a = one(c, 'push');
    check(!!a && a.refspecs.length === 0, `R-1: a bracket after a leader word: ${c} is one push`, show(c));
  }
  a = one('cd a && cd b && git push', 'push');
  check(!!a && a.dir === 'a/b', 'R-1: a relative cd joins the folder in force (a/b)', show('cd a && cd b && git push'));
  for (const c of ['cd a && cd ~/x && git push', 'cd a && cd $HOME && git push', 'cd a && cd /abs && git push']) {
    a = one(c, 'push');
    check(!!a && !String(a.dir).startsWith('a/'), `R-1: a home, variable or absolute cd is not joined: ${c}`, show(c));
  }
  a = one('(cd wt) && git push', 'push');
  check(!!a && (a.dir ?? null) === null, 'R-1: (cd wt) && git push pushes in the starting folder', show('(cd wt) && git push'));
  const mix = acts('(cd wt && git commit -m "$(cat msg)") && git push');
  const c = mix.find(x => x.kind === 'commit'); const p = mix.find(x => x.kind === 'push');
  check(mix.length === 2 && !!c && c.dir === 'wt' && !!p && (p.dir ?? null) === null, 'R-1: commit in wt, push in the starting folder', JSON.stringify(mix.map(x => [x.kind, x.dir])));
  const q = acts('git commit -m "fix (a && b)"');
  check(q.length === 1 && q[0].kind === 'commit', 'R-2: a quoted bracket is text: one commit', show('git commit -m "fix (a && b)"'));
  a = one('{ cd wt && git push; }', 'push');
  check(!!a && a.dir === 'wt', 'R-2: { cd wt && git push; } pushes in wt', show('{ cd wt && git push; }'));
  a = one('git push)', 'push');
  check(!!a && (a.dir ?? null) === null, 'E-1: a stray ) pops nothing: a push in the starting folder', show('git push)'));
  a = one('(cd wt && git push', 'push');
  check(!!a && a.dir === 'wt', 'E-2: an unclosed ( keeps wt to the end of the line', show('(cd wt && git push'));
  a = one('diff <(git push origin b) x', 'push');
  check(!!a && a.refspecs[0]?.src === 'b', 'E-3: <( ) keeps today\'s reading', show('diff <(git push origin b) x'));
  a = one('x=`git push` && echo (a)', 'push');
  check(!!a, 'E-3: a backtick pair keeps today\'s reading', show('x=`git push`'));
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: S3 on a bracketed push');
  const g = await makeGoodPacketCopy();
  try {
    const opts = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} };
    const at = (cwd: string, command: string) => hookDecision({ command, cwd, sessionId: '' }, opts);
    const main = g.root;
    gitc(main, 'push', '-q', '-u', 'origin', g.branch);
    gitc(main, 'config', 'remote.origin.url', 'https://github.com/o/r.git');
    gitc(main, 'config', 'remote.origin.pushurl', g.repo.origin);
    gitc(main, 'checkout', '-q', 'main');
    const wt = join(g.home, 'wt-ready');
    gitc(main, 'worktree', 'add', '-q', wt, g.branch);
    const short = (h: string) => h.replace(/^sha256:/, '').slice(0, 12);
    const handed = diffHash(wt, 'origin', 'main').hash;
    const p = readPacket(g.dir);
    p.handed_over = { at: '2026-12-09T05:00:00Z', diff_hash: handed, packet_hash: 'sha256:x', draft: false, ready: { at: '2026-12-09T05:00:00Z', diff_hash: handed, packet_hash: 'sha256:x' } };
    writePacket(g.dir, p);
    writeFileSync(join(wt, 'lib', 'extra.dart'), 'void extra() {}\n');
    commitAll(wt, withRefs('extra', g.beadRef));
    const now = diffHash(wt, 'origin', 'main').hash;
    const want = `S3 push: ${g.branch} was handed over for diff ${short(handed)}, this push makes it ${short(now)} | fix:`;
    for (const c of [`(cd ${wt} && git push)`, `(cd ${wt} && git push origin ${g.branch})`]) {
      const r = await at(main, c);
      check(r.code === 2 && r.lines.some(l => l.startsWith(want)), `R-3: ${c} is blocked with the S3 line`, r.code + '|' + r.lines.join('\n'));
    }
  } finally {
    g.cleanup();
  }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: skip records');
  const g = await makeGoodPacketCopy();
  try {
    const opts = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} };
    const main = g.root;
    gitc(main, 'push', '-q', '-u', 'origin', g.branch);
    gitc(main, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    gitc(main, 'config', 'remote.origin.pushurl', g.repo.origin);
    gitc(main, 'checkout', '-q', 'main');
    const wt = join(g.home, 'wt-skip');
    gitc(main, 'worktree', 'add', '-q', wt, g.branch);
    const p0 = readPacket(g.dir);
    p0.change.url = 'https://github.com/acme/app/pull/84';
    writePacket(g.dir, p0);
    const tip = gitc(wt, 'rev-parse', 'HEAD').trim();
    const want = diffHash(main, 'origin', 'main', { head: tip }).hash;
    const empty = diffHash(main, 'origin', 'main').hash;
    const bypasses = () => readPacket(g.dir).gate_bypass;
    const last = () => bypasses()[bypasses().length - 1];
    const run = (command: string) => hookDecision({ command, cwd: main, sessionId: '' }, opts);
    check(want !== empty, 'R-4: the fixture branch differs from main', want);
    for (const c of [`gh pr ready ${g.branch}`, 'gh pr ready 84', `git -C ${wt} push`]) {
      const n = bypasses().length;
      const r = await run(`KG_PR_GATE_SKIP=why ${c}`);
      check(r.code === 0 && bypasses().length === n + 1, `R-4: a skip of ${c} is recorded on the packet`, r.code + '|' + r.lines.join('\n') + `|${n}->${bypasses().length}`);
      check(bypasses().length > n && last().diff_hash === want && last().diff_hash !== empty, `R-4: ${c}: the hash is the measure of the branch's last commit`, JSON.stringify(last()));
    }
    const rr = readPacket(g.dir).handed_over.ready;
    check(rr.at !== '' && rr.diff_hash === want, 'R-4: a skipped mark-ready still writes the ready record, so S3 guards later pushes', JSON.stringify(rr));
    const n = bypasses().length;
    const log = join(g.kgDir, 'activity.log');
    const r = await run('KG_PR_GATE_SKIP=why gh pr ready 999');
    let text = ''; try { text = readFileSync(log, 'utf-8'); } catch { /* none */ }
    check(r.code === 0 && bypasses().length === n && text.includes('gh pr ready 999'), 'R-4: a skip naming a number no packet recorded writes only the activity line', r.code + '|' + r.lines.join('\n'));
  } finally {
    g.cleanup();
  }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: the ready record');
  const g = await makeGoodPacketCopy();
  try {
    const deps = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} };
    const run = (command: string) => hookDecision({ command, cwd: g.root, sessionId: '' }, deps);
    const ready = () => readPacket(g.dir).handed_over.ready;
    const branchHash = () => diffHash(g.root, 'origin', 'main', { head: gitc(g.root, 'rev-parse', g.branch).trim() }).hash;
    gitc(g.root, 'push', '-q', '-u', 'origin', g.branch);
    gitc(g.root, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    gitc(g.root, 'config', 'remote.origin.pushurl', g.repo.origin);
    const url = 'https://github.com/acme/app/pull/84';
    const d = await runExport({ root: g.root, draft: true, url, sessionId: '', ...deps });
    check(d.exitCode === 0 && ready().at === '', 'R-5: a draft export leaves handed_over.ready empty', `${d.exitCode} ${d.lines.join('\n')} ${JSON.stringify(ready())}`);
    const e = await runExport({ root: g.root, draft: false, url, sessionId: '', ...deps });
    check(e.exitCode === 0 && ready().at === '' && readPacket(g.dir).handed_over.draft === false, 'R-5: a ready export leaves handed_over.ready empty', `${e.exitCode} ${e.lines.join('\n')} ${JSON.stringify(ready())}`);

    let r = await run('gh pr ready 84 && gh pr ready 999');
    check(r.code === 2 && ready().at === '', 'R-7: another action of the line is blocked: no ready record', `${r.code} ${r.lines.join('\n')} ${JSON.stringify(ready())}`);

    r = await run('gh pr ready 84');
    const want = branchHash();
    check(r.code === 0 && ready().at !== '' && ready().diff_hash === want && ready().packet_hash === readPacket(g.dir).handed_over.packet_hash, 'R-6: gh pr ready 84 let through writes the ready record', `${r.code} ${r.lines.join('\n')} ${JSON.stringify(ready())} want ${want}`);
    check(r.lines.some(l => l.includes('is marked ready')), 'R-6: and prints the marked-ready line', r.lines.join('\n'));
    r = await run('git push');
    check(r.code === 0, 'R-6: a push of the same commit is free', `${r.code} ${r.lines.join('\n')}`);

    r = await run('gh pr ready --undo 84 && gh pr ready 84');
    check(r.code === 0 && ready().at !== '', 'R-7: undo then ready ends with a ready record (command order)', `${r.code} ${r.lines.join('\n')} ${JSON.stringify(ready())}`);
    r = await run('gh pr ready 84 && gh pr ready --undo 84');
    check(r.code === 0 && ready().at === '', 'R-7: ready then undo ends with no ready record (command order)', `${r.code} ${r.lines.join('\n')} ${JSON.stringify(ready())}`);

    for (const c of ['glab mr update 84 --ready', "gh pr create --title t --body b", 'glab mr create --title t --description d', 'gh pr ready 84 && gh pr ready 84']) {
      await run('gh pr ready --undo 84');
      r = await run(c);
      check(r.code === 0 && ready().at !== '' && ready().diff_hash === branchHash(), `${c.includes('&&') ? 'E-4' : 'R-6'}: ${c} writes the ready record`, `${r.code} ${r.lines.join('\n')} ${JSON.stringify(ready())}`);
    }
    // E-6: an unwritable packet keeps its old record and the line still passes
    await run('gh pr ready --undo 84');
    const fileMode = statSync(join(g.dir, 'packet.json')).mode; const dirMode = statSync(g.dir).mode; // restored as they were: no literal executable mode in a test
    chmodSync(join(g.dir, 'packet.json'), 0o444); chmodSync(g.dir, 0o555);
    try { r = await run('gh pr ready 84'); } finally { chmodSync(g.dir, dirMode); chmodSync(join(g.dir, 'packet.json'), fileMode); }
    check(r.code === 0 && ready().at === '', 'E-6: an unwritable packet keeps its old record', `${r.code} ${r.lines.join(' | ')} ${JSON.stringify(ready())}`);
    await run('gh pr ready 84');
    writeFileSync(join(g.root, 'lib', 'after_ready.dart'), 'void afterReady() {}\n'); commitAll(g.root, withRefs('after ready', g.beadRef));
    r = await run('git push');
    check(r.code === 2 && r.lines.some(l => l.startsWith('S3 push:')), 'R-6: a push of a new commit is blocked by S3', `${r.code} ${r.lines.join('\n')}`);
    r = await run('gh pr ready --undo 84 && git push');
    check(r.code === 0 && ready().at === '', 'R-7: undo and push: the record is gone, the push passes', `${r.code} ${r.lines.join('\n')}`);
    writeFileSync(join(g.root, 'lib', 'later.dart'), 'void later() {}\n'); commitAll(g.root, withRefs('later', g.beadRef));
    r = await run('git push');
    check(r.code === 0, 'R-7: with no ready record a push of a new commit is not blocked by S3', `${r.code} ${r.lines.join('\n')}`);
  } finally {
    g.cleanup();
  }
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: the way out in words');
  const g = await makeGoodPacketCopy();
  try {
    const deps = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} };
    gitc(g.root, 'push', '-q', '-u', 'origin', g.branch);
    const h = diffHash(g.root, 'origin', 'main').hash;
    const p = readPacket(g.dir);
    p.handed_over = { at: '2026-12-09T05:00:00Z', diff_hash: h, packet_hash: 'sha256:x', draft: false, ready: { at: '2026-12-09T05:00:00Z', diff_hash: h, packet_hash: 'sha256:x' } };
    writeFileSync(join(g.root, 'lib', 'more.dart'), 'void more() {}\n'); commitAll(g.root, withRefs('more', g.beadRef));
    for (const [url, draft, ready] of [['https://github.com/acme/app/pull/84', 'gh pr ready --undo 84 && git push', 'gh pr ready 84'], ['https://gitlab.example/acme/app/-/merge_requests/9', 'glab mr update 9 --draft && git push', 'glab mr update 9 --ready']]) {
      p.change.url = url; writePacket(g.dir, p);
      const r = await hookDecision({ command: 'git push', cwd: g.root, sessionId: '' }, deps);
      const line = r.lines.find(l => l.startsWith('S3 push:')) ?? '';
      const at = [line.indexOf('kg change evidence run'), line.indexOf(draft), line.indexOf('already a draft'), line.lastIndexOf('kg change export --url <address>'), line.lastIndexOf(ready)];
      check(at.every(x => x >= 0) && at.every((x, i) => i === 0 || x > at[i - 1]) && line.endsWith('each as its own call'), `R-9: the S3 line for ${url.includes('gitlab') ? 'GitLab' : 'GitHub'} names the routes in order`, line);
    }
  } finally {
    g.cleanup();
  }
  const read = (f: string) => readFileSync(join(ROOT, f), 'utf-8');
  const work = read('skills/kg-work/SKILL.md');
  check(work.includes('as its own Bash call, because the gate hook judges a whole command line before any part of it runs'), 'R-10: kg-work block 9 holds the separate-calls sentence');
  check(/`commit: <branch> has no packet` for a commit of documents only/.test(read('skills/kg-troubleshooting/SKILL.md')) && read('skills/kg-troubleshooting/SKILL.md').includes('kg change new <slug> --bead <ref> --short'), 'R-10: kg-troubleshooting holds the documents-only row');
  for (const f of ['kg-work', 'kg-troubleshooting']) check(read(`skills/${f}/SKILL.md`) === read(`.claude/skills/${f}/SKILL.md`), `R-10: the installed copy of ${f} equals the shipped file`);
}

async function partF(): Promise<void> {
  console.error('\n📋 Part F: an old branch');
  const fx = makePrProject({ prefix: 'kg-old-branch-' });
  try {
    writeFileSync(join(fx.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    const deps = { userFile: join(fx.home, '.knowledge-graph', 'knowledge.json'), env: {} };
    const wt = join(fx.home, 'wt-old');
    gitc(fx.root, 'worktree', 'add', '-q', '-b', 'feat/old', wt);
    writeFileSync(join(wt, '.knowledge-graph', 'settings.json'), '{}\n'); // the branch was made before the change-flow section existed
    mkdirSync(join(wt, 'lib'), { recursive: true }); writeFileSync(join(wt, 'lib', 'z.dart'), 'void z() {}\n'); gitc(wt, 'add', 'lib/z.dart');
    const plain = 'change flow missing: run kg init';
    const all = async (want: string, label: string): Promise<void> => {
      for (const c of ['git commit -m x', 'git push', 'gh pr ready feat/old']) {
        const r = await hookDecision({ command: c, cwd: wt, sessionId: '' }, deps);
        check(r.code === 2 && r.lines.includes(want), `R-11: ${label}: ${c}`, `${r.code} ${r.lines.join(' | ')}`);
      }
      const b = await primeBlock(wt, deps);
      check(b.lines.includes(want), `R-11: ${label}: kg prime`, b.lines.join(' | '));
    };
    // the branch's copy is not read: the old branch is judged like any other
    for (const [c, code, line] of [['git commit -m x', 2, 'commit: feat/old has no packet'], ['git push', 0, ''], ['gh pr ready feat/old', 2, 'S0 packet: branch feat/old has no packet']] as const) {
      const r = await hookDecision({ command: c, cwd: wt, sessionId: '' }, deps);
      check(r.code === code && !r.lines.some(l => l.includes('change flow missing')) && (line ? r.lines.some(l => l.startsWith(line)) : r.lines.length === 0), `R-11: the main folder has the section: ${c}`, `${r.code} ${r.lines.join(' | ')}`);
    }
    const old = await primeBlock(wt, deps);
    check(!old.lines.some(l => l.includes('change flow missing')) && old.lines.some(l => l.startsWith('no packet: open one')), 'R-11: the main folder has the section: kg prime', old.lines.join(' | '));
    const shared = join(fx.kgDir, 'settings.json');
    const keep = readFileSync(shared, 'utf-8');
    writeFileSync(shared, '{}\n');
    await all(plain, 'no section anywhere');
    const off = JSON.parse(keep); off.pr.enabled = false; writeFileSync(shared, JSON.stringify(off));
    await all(plain, 'E-7: the main folder has pr.enabled false');
  } finally {
    fx.cleanup();
  }
}

/** The end marks of E-2: the word behind `<<`, and the line that ends the text. */
const MARKS: [string, string][] = [
  ["E'F'", 'EF'], ['\\E', 'E'], ['"E F"', 'E F'], ['E\\F', 'EF'], [`'E'"F"`, 'EF'], ["'E\\F'", 'E\\F'], ['"E\\F"', 'E\\F'], ["$'EF'", 'EF'], ['E\\\nF', 'EF'], ["''", ''],
];
/** The words of E-1 and E-4: what stands behind `<<<`. */
const WORDS = ['"x"', 'x', 'x <<< y', '"$(git push)"', '$(git push)', `"'$(git push)'"`, '"`git push`"', '`git push`', `"'\`git push\`'"`, "'$(git push)'", '"\\$(git push)"', "'`git push`'", '"\\`git push\\`"'];
const JOINS = [';', '&&', '||', '|', '&', '\n'];

/** Every opening with every end mark or word and every join. The text holds a merge; a push joins the opening line and a commit follows. */
function table(): { line: string; join: string; noEnd?: boolean }[] {
  const rows: { line: string; join: string; noEnd?: boolean }[] = [];
  for (const join of JOINS) {
    for (const [mark, end] of MARKS) {
      rows.push({ join, line: `cat <<${mark} ${join} git push\ngh pr merge 1\n${end}\ngit commit -m a` });
      rows.push({ join, line: `cat <<-${mark} ${join} git push\n\tgh pr merge 1\n\t${end}\ngit commit -m a` });
    }
    for (const w of WORDS) rows.push({ join, line: `cat <<< ${w} ${join} gh pr merge 1\ngit commit -m a` });
  }
  // the bash 3.2 of macOS ends a `$(...)` at a `)` inside a text and runs nothing there; bash 5 and zsh run the push, so that line has no row
  for (const [, line] of PUSH_LINES) if (!line.includes('cat <<E\n)')) rows.push({ join: ';', line });
  for (const line of NOEND_PUSH) rows.push({ join: ';', line, noEnd: true });
  rows.push({ join: ';', line: 'git commit -F - 0<<E\nE' });
  // rows only where the bash 3.2 of macOS and bash 5 run the same: `$$(` is a syntax error, a line with an open quote stops bash,
  // and 3.2 runs nothing behind an apostrophe in a text inside `$(...)`
  for (const [, line] of MORE_LINES) if (!line.includes('$$(') && !line.includes('echo "a\n') && !line.includes("don't\nEOF)")) rows.push({ join: ';', line });
  for (const join of JOINS) for (const line of JOINED.filter(l => l.startsWith(`cat <<< x ${join} `))) rows.push({ join, line });
  return rows;
}

/** E-7: kg takes the sign for a text, or does not decode the end mark, so no line ends it: refused. */
const NOEND_PUSH = [
  'echo $[1<<2]\ngit push', 'a[1<<2]=3\ngit push', 'echo ${x:1<<2}\ngit push', 'echo ${a[1<<2]}\ngit push', "cat <<$'E\\tF'\nx\nE\tF\ngit push",
];

/** E-7 to E-10, and the two places where a sign or a piece must not hide the next line: each is judged as bash runs it. */
const PUSH_LINES: [string, string][] = [
  ['E-7', "x=$(cat <<'EOF'\nhi\nEOF)\ngit push"],
  ['E-8', '0<<E git push\nx\nE'], ['E-8', 'git push origin main 3<<E\nE'],
  ['E-9', "cat <<< $'it\\'s done'; git push"], ['E-9', "echo $'it\\'s'; git push"], ['E-9', `echo "$(echo $'it\\'s'; git push)"`], ['E-9', "echo $'a\\\\'; git push"], ['E-9', `echo "cost $'"; git push`],
  ['E-10', 'echo "$(cat <<A $(echo x\n)\ntext\nA\ngit push)"'], ['E-10', 'echo "$(echo ${x# #} ; cat <<E\n)\nE\ngit push)"'],
  ['R-5', 'echo $((1 << 2))\ngit push\n2'], ['R-5', 'echo "$(echo $((1 << 2))\ngit push\n2\n)"'], ['R-7', "echo $$'a\\'; git push"],
];

/** E-11 to E-13: each line with what kg judges in it. */
const MORE_LINES: [string, string, string[]][] = [
  ['E-11', `git commit -m "$(cat <<'EOF'\nmsg\nEOF)"\ngit push\ngh pr create --body "$(cat <<'EOF'\nbody\nEOF\n)"`, ['commit', 'push', 'open']],
  ['E-11', "x=$(cat <<'EOF'\ndon't\nEOF)\ngit push", ['push']],
  ['E-12', 'cat <<A\ngit push\nA\necho $[1<<2]', []],
  ['E-12', "cat <<$$'E'\nx\n$$E\ngit push", ['push']],
  ['E-13', 'echo "$(true # <<X\ngit push)"\nX', ['push']],
  ['E-13', 'echo $$(git push)', ['push']],
  ['E-13', 'echo "$(true # <<X\necho hi)"\nX\n# 1) push\ngit push', ['push']],
  ['E-13', "echo $$$'it\\'s'; git push", ['push']],
  ['E-13', "echo $$'a'; git push", ['push']],
  ['E-13', "grep 'x$' f; git push", ['push']],
  ['E-13', 'echo "cost $"; git push', ['push']],
  ['E-14', 'git push; cat <<E\nhello', ['push']],
  ['R-4', 'echo "$(cat <<< "$(git push)")"', ['push']], ['R-4', 'echo "$(cat <<< `git push`)"', ['push']], ['R-4', 'echo "$(cat <<< \'$(git push)\')"', []],
  ['E-2', "x=$(git commit -F - <<''\n)", ['commit']],
  ['E-2', "x=$(git commit -F - <<''\nabc\n)\ngit push", ['commit', 'push']],
  ['E-2', "x=$(cat <<''\n)\ngit push", ['push']],
  ['E-2', 'echo "$(cat <<\'\'\n)"\ngit push', ['push']],
];

/** E-15, and `<<-` and two texts inside `$(...)`. No table rows: the bash 3.2 of macOS ends a `$(...)` at a `)` inside a text. */
const INNER_LINES: [string, string, string][] = [
  ['E-15', 'echo "$(cat $(dirname x)#y <<E\n:)\nE\ngit push)"', 'push'],
  ['E-15', 'echo "$(cat a\\ #y <<E\n:)\nE\ngit push)"', 'push'],
  ['E-15', 'echo "$(cat $((1+1))#y <<E\n:)\nE\ngit push)"', 'push'],
  ['E-15', 'echo "$(true; #y <<E\n:)"\ngit push\nE', 'push'],
  ['E-15', 'echo "$(true #y <<E\n:)"\ngit push\nE', 'push'],
  ['E-15', 'echo "$(true\n#y <<E\n:)"\ngit push\nE', 'push'],
  ['E-5', 'echo "$(cat <<-E\n\tgit push\n\tE\ngh pr merge 1)"', 'merge'],
  ['E-5', 'echo "$(cat <<A <<B\ngit push\nA\ngit push\nB\ngh pr merge 1)"', 'merge'],
];

/** A text whose end line kg does not find (`<<$'E\tF'`, not decoded), with an apostrophe in it: what stands behind is the rest. */
const BEHIND = "cat <<$'E\\tF'\ndon't\nE\tF\n";
/** E-16: rests that can hold a push, a commit or a merge. */
const MAY = [
  'git push', 'git -C /src/gh push', 'git -C commit push', 'git -c a="x" -C commit push', '/usr/bin/git push', 'git \\\npush', 'gi\\\nt push', 'git pu""sh', 'bash -c "git push"',
  'git commit -m "a\nb" && git push', 'x=$(git push\n)', 'gh pr -R cli/git merge 36', 'gh pr new', 'glab mr update 3 --description "x" --ready', 'glab mr accept 3', 'gh api -X post repos/o/r/pulls', '# git push',
];
/** R-1: each of the three commands behind a `<<<` with each join. */
const JOINED: string[] = JOINS.flatMap(j => ['git push', 'git commit -m a', 'gh pr merge 1'].map(c => `cat <<< x ${j} ${c}`));

/** E-17: the text of an earlier command still waits when a later bracket cannot be closed. */
const WAITING = 'git push <<A; echo "$(cat <<$\'E\\tF\'\nx\nE\tF\n)"';

/** E-12, E-14, E-17, and a rest inside a `bash -c` line: each is refused. */
const REFUSED: [string, string][] = [
  ['E-12', 'cat <<A\ngit push\nA\necho $[1<<2]\ngit push'],
  ['E-14', 'git push; git commit <<X -m a'],
  ['E-2', "cat <<E'F'\ngit push"], ['E-2', 'git commit -F - <<E\nx'],
  ['R-8', 'echo `cat <<X\ngit push`'],
  ['E-17', 'echo "$(cat <<$\'E\\tF\'\n:)\nE\tF\ngit push\n)"'], ['E-17', 'git commit -m "$(cat <<$\'E\\tF\'\ntext\nE\tF\n)"'], ['E-17', 'echo $(git push) $(cat <<X'],
  ['E-17', 'echo $[1<<$(git push)]'], ['E-17', 'echo $[1<<`git push`]'],
  ['E-17', WAITING], ['E-17', 'echo $(cat <<< x; git push'],
  ['E-17', "bash -c 'cat <<X\ngit push'"], ['E-17', 'echo $(echo $[1<<2]\ngit push\n)'],
];

const count = (l: string[], k: string) => l.filter(x => x === k).length;
const KINDS = ['push', 'merge', 'commit'];

function partG(): void {
  console.error('\n📋 Part G: where a text ends');
  const refused = (c: string): boolean => analyzeCommand(c).noEnd === true;
  const is = (id: string, c: string, want: string[]) => {
    const got = acts(c).map(a => a.kind);
    check(!refused(c) && JSON.stringify(got) === JSON.stringify(want), `${id}: ${JSON.stringify(c)} is [${want.join(', ')}]`, show(c));
  };
  const no = (id: string, c: string) => check(refused(c), `${id}: ${JSON.stringify(c)} is refused`, show(c));
  is('E-1', 'cat <<< "x"; git push', ['push']);
  is('E-1', 'cat <<<x && gh pr merge 1', ['merge']);
  is('E-1', 'cat 0<<< x; git push', ['push']);
  is('E-1', 'cat <<< x\ngit commit -m a', ['commit']);
  is('E-1', 'cat <<< x <<< y; git push', ['push']);
  is('E-1', 'git push <<< x', ['push']);
  check(acts('git push <<< x')[0]?.refspecs.length === 0, 'E-1: git push <<< x names no branch', show('git push <<< x'));
  for (const [mark, end] of MARKS) is('E-2', `cat <<${mark}\ngit push\n${end}\ngh pr merge 1`, ['merge']);
  is('E-2', "cat <<-E'F'\n\tgit push\n\tEF\ngh pr merge 1", ['merge']);
  is('E-3', "cat <<E'F' && git push\ngh pr merge 1\nEF", ['push']);
  is('E-3', "cat <<A <<'B'; git push\ngh pr merge 1\nA\ngh pr merge 1\nB", ['push']);
  for (const w of ['"$(git push)"', '$(git push)', `"'$(git push)'"`, '"`git push`"', '`git push`', `"'\`git push\`'"`]) is('E-4', `cat <<< ${w}`, ['push']);
  for (const w of ["'$(git push)'", '"\\$(git push)"', "'`git push`'", '"\\`git push\\`"']) is('E-4', `cat <<< ${w}`, []);
  is('E-5', 'echo "$(cat <<< x; git push)"', ['push']);
  is('E-5', 'echo $(cat <<< ")"; git push)', ['push']);
  for (const [mark, end] of MARKS) {
    is('E-5', `echo "$(cat <<${mark}\ngit push\n${end}\ngh pr merge 1)"`, ['merge']);
    is('E-5', `echo $(cat <<${mark}\ngit push )\n${end}\ngh pr merge 1)`, ['merge']);
  }
  is('E-6', '$((1 << 2))', []);
  is('E-6', 'echo "a <<< b"; git push', ['push']);
  is('E-6', '# <<< x\ngit push', ['push']);
  for (const [id, line] of PUSH_LINES) is(id, line, ['push']);
  const named = acts('git push origin main 3<<E\nE')[0]?.refspecs.map(r => r.src);
  check(JSON.stringify(named) === '["main"]', 'E-8: a number before << names no branch', JSON.stringify(named));
  is('E-8', 'git commit -F - 0<<E\nE', ['commit']);
  const paths = acts('git commit -F - 0<<E\nE')[0]?.commit?.paths;
  check(JSON.stringify(paths) === '[]', 'E-8: a number before << is no path', JSON.stringify(paths));
  for (const [id, line, want] of MORE_LINES) is(id, line, want);
  for (const [id, line, want] of INNER_LINES) is(id, line, [want]);
  for (const line of JOINED) is('R-1', line, [line.endsWith('git push') ? 'push' : line.endsWith('1') ? 'merge' : 'commit']);
  for (const line of NOEND_PUSH) no('E-7', line);
  for (const [id, line] of REFUSED) no(id, line);
  for (const line of MAY) no('E-16', BEHIND + line);
  for (const line of ['git status; git log --oneline', 'echo hi', 'gh pr view 3']) is('E-16', BEHIND + line, []);
  is('E-17', 'echo "$(echo $(cat <<E\nx\nE\n) # it\'s\ngit push)"', ['push']);
  is('E-17', 'out="$(git commit -m "$(cat <<\'EOF\'\nmsg\nEOF\n)" # don\'t sign\ngit push)"', ['commit', 'push']);
  is('E-17', 'echo "$(echo \'a << b\' # it\'s\ngit push)"', ['push']);
  is('E-17', 'echo "$[1<<$(git push)]"', ['push']);
  is('E-17', 'cat <<A', []);
  is('E-17', 'echo "$(echo $(cat <<E\nx\nE\n) # it\'s\nls)"', []);
  is('E-17', 'echo "$(echo \'a << b\' # it\'s\nls)"', []);
  is('R-8', 'echo $(cat <<X\nhello', []);
  is('R-8', 'git push; echo $(cat <<X\nhello', ['push']);
  is('R-8', 'echo `cat <<X\nhello`', []);
  for (const [name, line] of [['20,000 lines without an end line', `cat <<X\n${'git status\n'.repeat(20000)}`], ['400 open substitutions with a text', '$(cat <<X '.repeat(400)]]) {
    const from = process.cpuUsage(); // processor time: a busy machine does not stretch it
    acts(line);
    const used = process.cpuUsage(from);
    check(used.user + used.system < 1_000_000, `E-20: ${name} are read in less than a second`, `${(used.user + used.system) / 1000} ms`);
  }
  // R-5 past one line: a `<<` in arithmetic or in a comment opens no text, so the next line is judged
  is('R-5', 'echo $((1 << 2))\ngit push', ['push']);
  is('R-5', '((x = 1 << 2))\ngit push', ['push']);
  is('R-5', 'echo $((1 << $n))\ngit push', ['push']);
  is('R-5', 'echo "$(echo $((1 << 2))\ngit push)"', ['push']);
  is('R-5', 'echo "$(true # <<X\ngit push)"', ['push']);
  is('R-5', 'echo $((1 + $(git push)))', ['push']);
  is('R-5', '((cat <<A\ngit push\nA\n) )', []);

  // the table against bash: a stand-in git and gh write down that they ran
  const dir = mkdtempSync(join(tmpdir(), 'kg-here-'));
  try {
    const log = join(dir, 'ran');
    writeExe(join(dir, 'git'), '#!/bin/sh\n[ "$1" = --version ] || echo "$1" >> "$RAN"\n');
    writeExe(join(dir, 'gh'), '#!/bin/sh\n[ "$1" = --version ] || echo "$2" >> "$RAN"\n');
    const bad: string[] = [];
    const rows = table();
    for (const { line, join: j, noEnd } of rows) {
      if (noEnd) { if (!refused(line)) bad.push(`${JSON.stringify(line)} is marked "no end mark for kg" and not refused`); continue; }
      writeFileSync(log, '');
      const r = spawnSync('bash', ['-c', `${line}\nwait`], { cwd: dir, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RAN: log }, stdio: 'ignore', timeout: 20000 });
      const ran = readFileSync(log, 'utf-8').split('\n').filter(Boolean);
      const got: string[] = acts(line).map(a => a.kind);
      const unsure = j === '&&' || j === '||'; // kg does not know the first answer
      const wrong = r.error || refused(line) || KINDS.some(k => count(got, k) < count(ran, k) || (!unsure && count(got, k) > count(ran, k)));
      if (wrong) bad.push(`${JSON.stringify(line)} bash [${ran}] kg [${got}]`);
    }
    check(bad.length === 0, `E-2: all ${rows.length} lines of the table are judged as bash runs them (R-1, R-2, R-3)`, `${bad.length} wrong, first: ${bad.slice(0, 8).join(' | ')}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const NO_END_LINE = 'kg-pr-gate: kg cannot tell where the text behind << ends, and what follows may push, commit, or open, update or merge a change | fix: write the end mark on a line of its own, or run that command in a call of its own';

/** E-18: the refusal through the hook itself. */
async function partGHook(): Promise<void> {
  console.error('\n📋 Part G: the refusal through the hook');
  const g = await makeGoodPacketCopy();
  const o = await makeGoodPacketCopy();
  const sess = await makeGoodPacketCopy();
  const bare = mkdtempSync(join(tmpdir(), 'kg-noproject-'));
  try {
    const deps = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} };
    const run = (command: string, cwd = g.root) => hookDecision({ command, cwd, sessionId: '' }, deps);
    const line = 'cat <<X\ngit push';
    const activity = (): string => { try { return readFileSync(join(g.kgDir, 'activity.log'), 'utf-8'); } catch { return ''; } };
    for (const c of [line, `KG_PR_GATE_SKIP="x" ${line}`, `KG_PR_GATE_SKIP="x" git push; ${line}`, `KG_PR_GATE_SKIP="x" ${WAITING}`]) {
      const before = activity();
      const r = await run(c);
      check(r.code === 2 && JSON.stringify(r.lines) === JSON.stringify([NO_END_LINE]), `E-18: ${JSON.stringify(c)} exits 2 with the one line`, `${r.code} ${r.lines.join(' | ')}`);
      check(readPacket(g.dir).gate_bypass.length === 0 && activity() === before, `E-18: ${JSON.stringify(c)} records nothing`, activity());
    }
    gitc(bare, 'init', '-q');
    // the commands in front of the rest, judged where the hook's folder gives no refusal: a push that its own project blocks
    const p = readPacket(o.dir);
    p.handed_over.ready = { at: new Date().toISOString(), diff_hash: '0'.repeat(64), packet_hash: '' };
    writePacket(o.dir, p);
    const front = `git -C ${o.root} push origin ${o.branch}`;
    const alone = async (cwd: string, label: string, code: number): Promise<void> => {
      const [got, push] = [await run(`${front}; ${line}`, cwd), await run(front, cwd)];
      check(push.code === code && JSON.stringify(got) === JSON.stringify(push), `E-18: ${label}: a push in front of the rest gets the answer of that push alone`, `${JSON.stringify(got)} vs ${JSON.stringify(push)}`);
    };
    gitc(sess.root, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    const fromSession = async (cwd: string, label: string): Promise<void> => {
      const at = (command: string) => hookDecision({ command, cwd, sessionId: '', sessionDir: sess.root }, deps);
      const rest = `; ${line}`;
      const named = await at(`gh pr merge 1 -R acme/app${rest}`);
      check(named.code === 2 && JSON.stringify(named.lines) === JSON.stringify([NO_END_LINE]), `E-18: ${label}, a merge of the session's repository in front: refused with the one line`, `${named.code} ${named.lines.join(' | ')}`);
      const [got, merge] = [await at(`gh pr merge 1 -R other/repo${rest}`), await at('gh pr merge 1 -R other/repo')];
      check(JSON.stringify(got) === JSON.stringify(merge), `E-18: ${label}, a merge of another repository in front: the answer of that merge alone`, `${JSON.stringify(got)} vs ${JSON.stringify(merge)}`);
      const view = await at(`gh pr view 1 -R acme/app${rest}`);
      check(view.code === 0 && !view.lines.includes(NO_END_LINE), `E-18: ${label}, gh pr view in front: no refusal`, `${view.code} ${view.lines.join(' | ')}`);
    };
    const same = async (cwd: string, label: string): Promise<void> => {
      const [got, push] = [await run(line, cwd), await run('git push', cwd)];
      check(JSON.stringify(got) === JSON.stringify(push), `E-18: ${label}: the answer a git push has there`, `${JSON.stringify(got)} vs ${JSON.stringify(push)}`);
    };
    await same(bare, 'a folder without a kg project');
    await alone(bare, 'a folder without a kg project', 0);
    await fromSession(bare, 'a folder without a kg project');
    writeFileSync(join(g.kgDir, 'settings.json'), '{}\n');
    await same(g.root, 'a kg project without the change flow');
    await alone(g.root, 'a kg project without the change flow', 2);
    await fromSession(g.root, 'a kg project without the change flow');
    writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    await same(g.root, 'a kg project whose change-flow section is missing');
  } finally {
    rmSync(bare, { recursive: true, force: true });
    g.cleanup();
    o.cleanup();
    sess.cleanup();
  }
}

/** E-16 through the script `setup-hooks.sh` writes: each refused line reaches kg. `kg` on PATH runs this source. */
function partGScript(): void {
  console.error('\n📋 Part G: the refusal through the installed script');
  const fx = makePrProject({ prefix: 'kg-here-hook-' });
  try {
    const set = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: fx.root, encoding: 'utf-8' });
    if (set.status !== 0) throw new Error(`setup-hooks.sh failed: ${(set.stderr || set.stdout).slice(-400)}`);
    const bin = join(fx.home, 'bin');
    mkdirSync(bin, { recursive: true });
    writeExe(join(bin, 'kg'), `#!/bin/sh\nexec "${process.execPath}" --import "${join(ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')}" "${join(ROOT, 'src', 'cli.ts')}" "$@"\n`);
    for (const rest of MAY) {
      const input = JSON.stringify({ session_id: 'H1', hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: fx.root, tool_input: { command: BEHIND + rest } });
      const r = spawnSync('bash', [join(fx.root, '.claude', 'hooks', 'kg-pr-gate.sh')], { cwd: fx.root, input, encoding: 'utf-8', env: { ...process.env, HOME: fx.home, PATH: `${bin}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: fx.root } });
      check(r.status === 2 && r.stderr.split('\n').includes(NO_END_LINE), `E-16: the installed script refuses ${JSON.stringify(rest)}`, `${r.status} ${r.stderr.slice(0, 200)}`);
    }
  } finally {
    fx.cleanup();
  }
}

partA();
try { partG(); } catch (e) { check(false, 'R-1: part G ran', (e as Error).stack ?? String(e)); }
try { await partGHook(); } catch (e) { check(false, 'R-8: the hook part ran', (e as Error).stack ?? String(e)); }
try { partGScript(); } catch (e) { check(false, 'R-8: the script part ran', (e as Error).stack ?? String(e)); }
try { await partB(); } catch (e) { check(false, 'R-3: part B ran', (e as Error).stack ?? String(e)); }
try { await partC(); } catch (e) { check(false, 'R-4: part C ran', (e as Error).stack ?? String(e)); }
try { await partD(); } catch (e) { check(false, 'R-6: part D ran', (e as Error).stack ?? String(e)); }
try { await partE(); } catch (e) { check(false, 'R-9: part E ran', (e as Error).stack ?? String(e)); }
try { await partF(); } catch (e) { check(false, 'R-11: part F ran', (e as Error).stack ?? String(e)); }
console.error(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
