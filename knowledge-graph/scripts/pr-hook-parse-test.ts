#!/usr/bin/env npx tsx
/**
 * The gate hook reads command substitutions and judges a push by the commit of its own folder (bead knowle-zfh9nz8).
 *   Part A: the parser (`splitSegments`, `analyzeCommand`), pure. E-1 to E-8, E-10 to E-13.
 *   Part B: `hookDecision` on a real linked worktree. E-9, E-14 to E-16.
 *   Part C: the docs text. E-17.
 * Every check line starts with its E id.
 */
import { analyzeCommand } from '../src/pr/hook-commands.js';
import { splitSegments } from '../src/pr/gate-hook.js';
import { resolveFolder, sameFolder } from '../src/pr/gate-target.js';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, rmSync, symlinkSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { makeGoodPacketCopy, withRefs } from './fixtures/pr-fixture.js';
import { writeExe } from './fixtures/exe.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { hookDecision } from '../src/pr/gate.js';
import { diffHash } from '../src/pr/diff-hash.js';

const ROOT = new URL('..', import.meta.url).pathname;
let failed = 0;
function check(cond: boolean, name: string, detail?: string): void {
  if (cond) console.error(`  ✅ ${name}`);
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const acts = (c: string) => analyzeCommand(c).actions;
const show = (c: string) => JSON.stringify(analyzeCommand(c));
const kinds = (c: string) => acts(c).map(a => a.kind).join(',');

function partA(): void {
  console.error('\n📋 Part A: the parser');
  check(kinds('echo $((1+2)) && git push') === 'push', 'E-1: $(( is arithmetic: one push, nothing for it', show('echo $((1+2)) && git push'));
  for (const c of ["echo '$(git push)'", 'echo \\$(git push)', 'echo "<(git push)"']) check(acts(c).length === 0, `E-2: ${c} gives no action`, show(c));
  const open = splitSegments('echo $(git push');
  check(acts('echo $(git push').length === 0 && open.length === 1 && open[0].words.join('|') === 'echo|$(git|push' && !open[0].subs?.length, 'E-3: an unclosed $( stays plain text, no action', JSON.stringify(open));
  const hd = 'git commit -m "$(cat <<\'EOF\'\nfix(pr): a (b)\n1) first\nEOF\n)"';
  const hdA = acts(hd);
  check(hdA.length === 1 && hdA[0].kind === 'commit' && hdA[0].commit?.paths.length === 0 && hdA[0].commit?.all === false, 'E-4: a heredoc with brackets inside $( ) in a commit message: one commit, as today', show(hd));
  const m84 = acts('echo $(echo $(gh pr merge 84))');
  check(m84.length === 1 && m84[0].kind === 'merge' && m84[0].changeRef === '84', 'E-5: nested substitution: one merge of 84', show('echo $(echo $(gh pr merge 84))'));
  const bt = acts('x=`gh pr ready 84`');
  check(bt.length === 1 && bt[0].kind === 'ready', 'E-5: a backtick pair: one ready', show('x=`gh pr ready 84`'));
  const dirOf = (c: string) => acts(c).find(a => a.kind === 'push')?.dir ?? null;
  check(dirOf('x=$(cd wt) && git push') === null, 'E-6: a cd inside a substitution does not move the outer line', String(dirOf('x=$(cd wt) && git push')));
  check(dirOf('x=$(cd wt && git push)') === 'wt', 'E-6: cd and push both inside the substitution: folder wt', String(dirOf('x=$(cd wt && git push)')));
  check(dirOf('cd wt && x=$(git push)') === 'wt', 'E-6: cd outside, push inside: folder wt', String(dirOf('cd wt && x=$(git push)')));
  check(dirOf('cd a && x=$(git -C b push)') === 'a/b', 'E-6: cd a then -C b inside: a/b', String(dirOf('cd a && x=$(git -C b push)')));
  check(analyzeCommand('x=$(KG_PR_GATE_SKIP=reason git push)').skipReason === 'reason', 'E-7: the bypass reason of an inner command is the line\'s', show('x=$(KG_PR_GATE_SKIP=reason git push)'));
  const ad = acts('gh pr ready 84 --undo && x=$(git push)').find(a => a.kind === 'push');
  check(!!ad && ad.afterDraft.length === 0, 'E-8: a push inside a substitution is not freed by an earlier mark-draft', show('gh pr ready 84 --undo && x=$(git push)'));
  for (const c of ['diff <(git push origin b) x', 'tee >(git push origin b)']) {
    const a = acts(c);
    check(a.length === 1 && a[0].kind === 'push' && a[0].refspecs.length === 1 && a[0].refspecs[0].src === 'b', `E-10: ${c}: one push of b`, show(c));
  }
  for (const c of ['echo "$(gh pr ready 84)"', 'echo "`gh pr ready 84`"']) {
    const a = acts(c);
    check(a.length === 1 && a[0].kind === 'ready' && a[0].changeRef === '84', `E-11: ${c}: one ready of 84`, show(c));
  }
  const o = acts('x=$(gh pr create --title t)'); const mg = acts('x=$(glab mr merge 23)'); const cm = acts('x=$(git commit -m msg)');
  check(o.length === 1 && o[0].kind === 'open', 'E-12: gh pr create inside $( ): one open', show('x=$(gh pr create --title t)'));
  check(mg.length === 1 && mg[0].kind === 'merge' && mg[0].changeRef === '23', 'E-12: glab mr merge inside $( ): merge of 23', JSON.stringify(mg));
  check(cm.length === 1 && cm[0].kind === 'commit', 'E-12: git commit inside $( ): one commit', JSON.stringify(cm));
  const esc = acts('x=`echo \\`gh pr merge 84\\``');
  check(esc.length === 1 && esc[0].kind === 'merge' && esc[0].changeRef === '84', 'E-13: an escaped backtick inside backticks: one merge of 84', JSON.stringify(esc));
}

/** `pushd` and `popd` move the folder of the commands after them, as `cd` does (knowle-d1pphpc R-7, R-8). */
function partD(): void {
  console.error('\n📋 pushd and popd');
  const dirOf = (c: string) => acts(c).find(a => a.kind === 'push')?.dir ?? null;
  const known: Array<[string, string | null]> = [
    ['pushd wt && git push', 'wt'], ['pushd wt >/dev/null && git push', 'wt'], ['pushd a && pushd b && git push', 'a/b'],
    ['pushd wt && popd && git push', null], ['cd a && pushd b && popd && git push', 'a'], ['pushd a && cd b && popd && git push', null],
    ['(pushd a && git push)', 'a'], ['(pushd a) && git push', null], ['pushd a && (popd) && popd && git push', null],
  ];
  const here = ROOT.replace(/\/$/, '');
  /** Can the hook tell the folder of the push: the flag of its line, and each folder moved through is there. */
  const told = (c: string): boolean => { const a = acts(c).find(x => x.kind === 'push'); return !!a && a.told.folder && a.moves.every(d => sameFolder(here, d)); };
  for (const [c, want] of known) check(dirOf(c) === want, `R-7: ${c}: folder ${want ?? 'of the hook'}`, String(dirOf(c)));
  for (const c of ['pushd && git push', 'pushd +1 && git push', 'pushd -n wt && git push', 'popd && git push', 'pushd wt && popd +0 && git push', 'popd; cd sub && git push', '(popd) || pushd && git push']) {
    check(!acts(c).find(a => a.kind === 'push')!.told.folder, `R-14: ${c}: a folder kg cannot tell`, show(c));
  }
  // after a form kg cannot follow, what was remembered is not to be trusted either
  for (const c of ['pushd /o && pushd && popd && git push', 'pushd a && pushd -n /o && popd && git push', 'pushd a && popd -n && popd && git push']) {
    check(!acts(c).find(a => a.kind === 'push')!.told.folder, `R-14: ${c}: a folder kg cannot tell`, show(c));
  }
  // E-25: each of these leaves a folder kg cannot tell, asked as the hook asks: the parser's folder, then `resolveFolder`
  const kindOf = (c: string) => (told(c) ? resolveFolder(here, here, dirOf(c)).kind : 'unknown');
  for (const c of ['pushd /tmp && pushd && popd && git push', 'pushd src && pushd -n /tmp && popd && git push', 'cd && git push', 'cd - && git push', 'cd - && cd .. && git push',
    'cd && cd .. && git push', 'cd $DIR && cd .. && git push', 'cd $DIR/.. && git push', 'cd ~/x && cd ../.. && git push', 'pushd src && cd && popd && git push', 'pushd src && cd - && popd && git push', `cd && git -C ${here} push`]) {
    check(kindOf(c) === 'unknown', `E-25: ${c}: a folder kg cannot tell`, `${dirOf(c)} ${kindOf(c)}`);
  }
  for (const c of ['cd src && cd .. && git push', "cd src && bash -c 'cd pr && git push'", `cd /tmp && cd ${here} && git push`, 'cd src 2>&1 && git push']) {
    check(kindOf(c) === 'ok', `E-25: ${c}: this repository`, `${dirOf(c)} ${kindOf(c)}`);
  }
  const more: Array<[string, string]> = [["cd /o && bash -c 'cd src && git push'", '/o/src'], ["cd /o && bash -c 'git push'", '/o'], ["cd /o && bash -c 'git -C src push'", '/o/src']];
  for (const [c, want] of more) check(dirOf(c) === want, `R-7: ${c}: folder ${want}`, String(dirOf(c)));
}

/** An inner line starts with the variables in force where it stands (knowle-d1pphpc R-7, R-8, E-26). */
function partE(): void {
  console.error('\n📋 the variables of an inner line');
  const repos = (c: string) => acts(c).map(a => String(a.repo)).join(',');
  const undo = 'gh pr ready --undo 1';
  for (const c of [`GH_REPO=o/x bash -c '${undo}'`, `export GH_REPO=o/x && bash -c '${undo}'`, `env GH_REPO=o/x sh -c '${undo}'`, `export GH_REPO=o/x && x=$(${undo})`]) {
    check(repos(c) === 'o/x', `E-26: ${c}: the inner command names o/x`, repos(c));
  }
  check(repos(`GH_REPO=o/y bash -c 'GH_REPO=o/x ${undo}'`) === 'o/x', 'E-26: a variable set inside wins over the outer one');
  check(repos(`GH_REPO=o/x x=$(${undo})`) === 'null', 'E-26: a prefix variable does not reach a substitution of its own segment');
  check(repos(`GH_REPO=o/x bash -c 'true' && bash -c '${undo}'`) === 'null', 'E-26: a prefix variable ends with its segment');
  const skip = analyzeCommand(`export KG_PR_GATE_SKIP=why && bash -c 'gh pr ready 1'`);
  check(skip.skipReason === 'why' && skip.actions[0]?.text.startsWith('KG_PR_GATE_SKIP=why ') === true, 'E-26: an exported skip reason is the inner command\'s', JSON.stringify(skip));
}

/** The closed list of forms (knowle-d1pphpc R-7, E-28, E-29), and a crossed table compared with what bash does. */
function partF(): void {
  console.error('\n📋 flags, GH_REPO, moves, joins');
  const last = (c: string) => acts(c)[0];
  check(last('gh pr ready 1 -R a/b -R c/d').repo === 'c/d', 'E-28: of several -R the last counts', show('gh pr ready 1 -R a/b -R c/d'));
  check(last('glab mr update 1 --draft -d "-Ra/b" -R c/d').repo === 'c/d', 'E-28: the value of another flag is no flag');
  check(last('gh -R a/b pr ready 1 -R c/d').repo === 'c/d', 'E-28: a flag before the verb counts in its place');
  for (const c of ['GH_REPO=a/b; gh pr ready 1', 'unset GH_REPO; gh pr ready 1', 'export GH_REPO; gh pr ready 1', 'export -n GH_REPO=a/b; gh pr ready 1', 'typeset -x GH_REPO=a/b; gh pr ready 1',
    'GH_REPO+=b; gh pr ready 1', 'for r in a; do export GH_REPO=a/b; done; gh pr ready 1', 'eval "export GH_REPO=a/b"; gh pr ready 1', 'GH_REPO=a/b; bash -c \'gh pr ready 1\'']) {
    check(last(c)?.told.repo === false, `E-28: ${c}: GH_REPO cannot be told`, show(c));
  }
  for (const [c, want] of [['gh pr ready -yR a/b 1', 'a/b'], ['gh pr ready 1 -dRa/b', 'a/b'], ['gh pr ready 1 -dR=a/b', 'a/b'], ['gh pr create -tR a/b', 'null'], ['GH_REPO=a/b gh pr ready 1 -R ""', 'a/b'],
    ['gh pr ready 1 -R ""', 'null'], ['export GH_REPO=a/b; (export GH_REPO=c/d; true); gh pr ready 1', 'a/b'], ['(export GH_REPO=c/d; true); gh pr ready 1', 'null'],
    ['export GH_REPO=a/b; for i in 1; do (export GH_REPO=c/d; true); done; gh pr ready 1', 'a/b']]) {
    check(String(acts(c).pop()?.repo) === want, `E-31: ${c}: repository ${want}`, show(c));
  }
  check(acts('gh pr ready -yR a/b 5')[0].changeRef === '5', 'E-31: the value of a bundle is no change number', show('gh pr ready -yR a/b 5'));
  check(last('echo $GH_REPO; gh pr ready 1').told.repo, 'E-28: $GH_REPO in an argument is no such word');
  for (const c of ['for i in 1; do while false; do true; done; cd o; done; git push', 'f()\n{ cd o; }; git push', 'command eval "cd o"; git push', 'case x in a) case y in b) :;; esac; cd o;; esac; git push',
    'case x in x) cd o;; esac; git push', 'eval "cd o"; git push', "trap 'cd o' EXIT; git push", 'exec cd o; git push', 'function f { cd o; }; f; git push', 'f () { cd o; }; f; git push',
    'env cd o; git push', 'nohup cd o; git push', 'sudo cd o; git push', 'time ( cd o ); git push', 'builtin cd o; git push', 'command -p cd o; git push', '{ cd o; }; git push', '! cd o; git push',
    'X=1 true && true cd o; git push', 'if true; then echo; fi; cd o && git push', "cd o && bash -c 'if true; then cd p; fi; git push'", "if true; then cd o; fi; bash -c 'git push'"]) {
    check(acts(c).find(a => a.kind === 'push')?.told.folder === false, `R-14: ${c}: the folder cannot be told`, show(c));
  }
  for (const c of ['for i in 1; do true; done; git push', 'cd o && git push', 'source x.sh && cd o && git push', '. x.sh; cd o && git push', "bash -c 'cd o && git push'", '(cd o && git push)']) {
    check(acts(c).find(a => a.kind === 'push')?.told.folder === true, `R-14: ${c}: the folder can be told`, show(c));
  }
  check(kinds('for b in x; do git push; done') === 'push', 'E-28: a command inside a loop is still judged', show('for b in x; do git push; done'));
  check(acts('git -C a -C b push')[0].dir === 'a/b' && acts('git -C /a -C . push')[0].dir === '/a/.', 'E-29: several git -C add up', show('git -C /a -C . push'));
  const joined = acts("bash -c 'gh pr ready --undo 1 && git push'");
  check(joined[1].afterDraft.join() === String(joined[0].id), 'E-29: a push is joined to the mark-draft of its own inner line', JSON.stringify(joined));
  const apart = acts("gh pr ready --undo 1; bash -c 'gh pr ready --undo 9 -R o/o && git push'");
  check(!apart[2].afterDraft.includes(apart[0].id) && new Set(apart.map(a => a.id)).size === 3, 'E-29: and never to one of the outer line', JSON.stringify(apart));
}

/**
 * The folder and the repository a form of a line gives, crossed, against bash: a stand-in `gh` writes down where it ran, with which
 * GH_REPO and which words. Where kg says "this repository", bash must reach this repository.
 */
function partG(): void {
  console.error('\n📋 the crossed table against bash');
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'kg-parse-table-')));
  const here = join(base, 'here'), other = join(base, 'other'), bin = join(base, 'bin'), log = join(base, 'gh.log');
  for (const d of [here, other, bin]) mkdirSync(d);
  writeExe(join(bin, 'gh'), `#!/bin/sh\nprintf '%s|%s|%s\\n' "$(pwd -P)" "$GH_REPO" "$*" > "${log}"\n`);
  symlinkSync(other, join(base, 'linkother'));
  symlinkSync(here, join(base, 'linkhere'));
  mkdirSync(join(here, 'sub'));
  symlinkSync(join(here, 'sub'), join(other, 'into'));
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  delete env.GH_REPO;
  const mine = 'acme/app', theirs = 'acme/other';
  const folders = ['', `cd ${other} && `, `cd ${other}; cd ${here} && `, `builtin cd ${other} && `, `command -p cd ${other} && `, `time -p cd ${other} && `,
    `pushd ${other} >/dev/null && `, `case x in x) cd ${other};; esac; `, `eval "cd ${other}"; `, `for i in 1; do cd ${other}; done; `, `f() { cd ${other}; }; f; `,
    `env cd ${other} && `, `cd ${other}; env cd ${here} && `, `cd ${other}; nohup cd ${here}; `, `cd ${other}; command cd ${here} && `,
    `cd ${join(base, 'linkother')} && `, `cd ${join(base, 'linkhere')} && `, `(cd ${other}; true); `, `cd ${other}; (cd ${here}; true); `, `case x in x) (true);; esac; `,
    `for i in 1; do while false; do true; done; cd ${other}; done; `,
    `time ( cd ${other} ); `, `cd ${other}; time ( cd ${here} ); `, `cd ${other}; sudo -n cd ${here}; `, `cd ${other}; { cd ${here}; }; `, `cd ${other}; if false; then cd ${here}; fi; `,
    `cd ${other}/into/.. && `, `cd ${other}/into; cd ..; `, `cd ${here}/sub/.. && `];
  const repos: Array<[string, string]> = [['', ''], ['', ` -R ${theirs}`], ['', ` -R ${mine} -R ${theirs}`], ['', ` -R ${theirs} -R ${mine}`], [`GH_REPO=${theirs} `, ''],
    [`export GH_REPO=${theirs} && `, ''], [`GH_REPO=${theirs}; export GH_REPO; `, ''], [`export GH_REPO=${mine}; GH_REPO=${theirs}; `, ''], [`declare -x GH_REPO=${theirs}; `, ''],
    [`export GH_REPO=${mine} && unset GH_REPO && `, ''], [`env GH_REPO=${theirs} `, ''],
    [`export GH_REPO=${theirs}; (export GH_REPO=${mine}; true); `, ''], [`(export GH_REPO=${theirs}; true); `, ''], [`GH_REPO=${theirs} `, ' -R ""'], ['', ` -dR ${theirs}`], ['', ` -dR${mine}`], [`export GH_REPO=${theirs} && `, ` -dR ${mine}`]];
  let lines = 0, agreed = 0;
  const wrong: string[] = [];
  for (const folder of folders) {
    for (const [lead, flag] of repos) {
      for (const wrap of [false, true]) {
        const plain = `${folder}${lead}gh pr ready --undo 1${flag}`;
        // the `env` prefix and the wrappers work in front of the command of the line; inside `bash -c` the whole line is the inner one
        const line = wrap ? `bash -c '${plain}'` : plain;
        rmSync(log, { force: true });
        spawnSync('bash', ['-c', line], { cwd: here, env, encoding: 'utf-8' });
        if (!existsSync(log)) continue;
        const [pwd, ghRepo, args] = readFileSync(log, 'utf-8').trim().split('|');
        const named = [...args.matchAll(/(?:^| )-d?R ?(\S+)/g)].pop()?.[1] ?? ghRepo;
        const truth = named ? named === mine : pwd === here;
        const action = analyzeCommand(line).actions[0];
        const written = action?.dir ? resolve(here, action.dir) : here;
        const at = existsSync(written) ? realpathSync(written) : written;
        // the question of the hook (R-7): a repository the command names, else GH_REPO, else the folder; what cannot be told is another one
        const inPlace = !!action && action.told.folder && action.moves.every(d => sameFolder(here, d)) && at === here;
        const says = !!action && (action.named ? action.named === mine : action.told.repo && (action.repo ? action.repo === mine : inPlace));
        lines++;
        if (says && truth) agreed++;
        if (says && !truth) wrong.push(line.split(base).join(''));
      }
    }
  }
  rmSync(base, { recursive: true, force: true });
  check(lines > 200 && agreed > 20 && wrong.length === 0, `E-28: ${lines} crossed lines: kg says "this repository" only where bash reaches it (${agreed} agree)`, wrong.join('\n'));
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: a real linked worktree');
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
    const pushes = [`cd ${wt} && git push`, `git -C ${wt} push`, `git -C ${wt} push origin HEAD`];

    let r = await at(main, `git -C ${wt} push origin nosuch:${g.branch}`);
    check(r.code === 0 && r.lines.length === 1 && r.lines[0].startsWith('kg-pr-gate: not gated: ') && r.lines[0].includes('nosuch'), 'E-9: a source that names no commit: exit 0, one not gated line naming it', r.code + '|' + r.lines.join('\n'));
    check(!r.lines.some(l => l.startsWith('S3 push')), 'E-9: no S3 block for it', r.lines.join('\n'));

    for (const c of pushes) {
      r = await at(main, c);
      check(r.code === 0, `E-14: ${c} passes while the worktree's diff equals the hand-over`, r.code + '|' + r.lines.join('\n'));
    }
    writeFileSync(join(wt, 'lib', 'extra.dart'), 'void extra() {}\n');
    commitAll(wt, withRefs('extra', g.beadRef));
    const now = diffHash(wt, 'origin', 'main').hash;
    const want = (b: string) => `S3 push: ${b} was handed over for diff ${short(handed)}, this push makes it ${short(now)} | fix:`;
    const blocked = (res: { code: number; lines: string[] }) => res.code === 2 && res.lines.some(l => l.startsWith(want(g.branch)));
    for (const c of pushes) {
      r = await at(main, c);
      check(blocked(r), `E-14: ${c} is blocked with the worktree's hash after one more commit`, r.code + '|' + r.lines.join('\n') + `|want ${short(now)}`);
    }
    for (const c of [`cd ${wt} && x=$(git push)`, `x=$(cd ${wt} && git push)`]) {
      r = await at(main, c);
      check(blocked(r), `E-15: ${c} is blocked with the worktree's hash`, r.code + '|' + r.lines.join('\n'));
    }
    r = await at(main, `x=$(cd ${wt}) && git push`);
    check(r.code === 0, 'E-15: x=$(cd wt) && git push is judged for the main checkout (no packet): passes', r.code + '|' + r.lines.join('\n'));
    r = await at(main, `git -C ${wt} push origin ${g.branch}`);
    check(blocked(r), 'E-16: git -C wt push origin <branch> is blocked with the worktree\'s hash', r.code + '|' + r.lines.join('\n'));
    r = await at(wt, 'git push');
    check(blocked(r), 'E-16: git push run inside the worktree is blocked with the worktree\'s hash', r.code + '|' + r.lines.join('\n'));
  } finally {
    g.cleanup();
  }
}

function partC(): void {
  console.error('\n📋 Part C: the docs text');
  const read = (f: string) => readFileSync(join(ROOT, f), 'utf-8');
  const hole = /unquoted heredoc/i;
  const header = read('src/pr/gate-hook.ts').split('*/')[0];
  const rule = read('.claude/rules/pr-flow.md');
  check(/command substitution/i.test(header) && hole.test(header), 'E-17: the header of gate-hook.ts names command substitutions and the unquoted heredoc hole');
  check(/command substitution/i.test(rule) && hole.test(rule), 'E-17: pr-flow.md names command substitutions and the unquoted heredoc hole');
  check(read('docs/testing.md').includes('scripts/pr-hook-parse-test.ts'), 'E-17: docs/testing.md names the test file');
  check(read('docs/key-files.md').includes('scripts/pr-hook-parse-test.ts'), 'E-17: docs/key-files.md names the test file');
}

partA();
partD();
partE();
partF();
partG();
try { await partB(); } catch (e) { check(false, 'E-14: part B ran', (e as Error).stack ?? String(e)); }
partC();
console.error(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
void rmSync;
