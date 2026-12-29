#!/usr/bin/env npx tsx
/**
 * The commit check reads a push, a commit and an opened change in every usual way of writing them (bead knowle-9fc3cv8).
 *   Part A: git's options between `git` and its command, `--git-dir`, and `gh api` / `glab api` (pure). R-1, R-2, R-3, R-5.
 *   Part B: a comment inside `$(...)`, with a table bash itself runs. R-4, R-9.
 *   Part C: the question of the installed script, which decides whether kg is started. R-6.
 *   Part D: the answers of the hook on real packets. R-3, R-7.
 *   Part E: two lines through the installed script with the real kg of this source. R-6, R-7.
 * Every check line starts with its R or E id.
 */
import { analyzeCommand, readings, type HookAction } from '../src/pr/hook-commands.js';
import { join, resolve } from 'path';
import { writeFileSync, readFileSync, mkdirSync, mkdtempSync, rmSync, existsSync, unlinkSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { writeExe } from './fixtures/exe.js';
import { makeGoodPacketCopy, makePrProject, withRefs } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { hookDecision } from '../src/pr/gate.js';
import { localTrailerChecks } from '../src/pr/trailer-check.js';
import { discoverProject } from '../src/project.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';

const ROOT = new URL('..', import.meta.url).pathname;
let failed = 0;
let passed = 0;
function check(cond: boolean, name: string, detail?: string): void {
  if (cond) passed++;
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const j = JSON.stringify;
const kinds = (c: string): string[] => analyzeCommand(c).actions.map(a => a.kind);
/** What an action says about the command, without its own text and numbers. */
const said = (c: string): string => j(analyzeCommand(c).actions.map((a: HookAction) => [a.kind, a.dir === '.' ? null : a.dir, a.branch, a.repo, a.draft, a.remote, a.refspecs, a.unjudged, a.commit, a.changeRef]));

// ---------- the rows of R-1: [line, the plain line it must be read as] ----------
const ONE_WORD = ['--no-pager', '-P', '-p', '--paginate', '--no-replace-objects', '--no-optional-locks', '--no-advice', '--literal-pathspecs', '--glob-pathspecs', '--no-lazy-fetch', '--exec-path=/x', '--bare', '--noglob-pathspecs', '--icase-pathspecs'];
const NEXT_WORD = ['-c a.b=c', '-C .', '--git-dir .git', '--work-tree .', '--namespace n', '--config-env a.b=HOME', '--attr-source HEAD', '--shallow-file f'];
const SAME_WORD = ['--git-dir=.git', '--work-tree=.', '--namespace=n', '--config-env=a.b=HOME', '--attr-source=HEAD'];
const QUOTED = ['-c "a.b=c d"', '-c a.b="c d"', '-C "."', '--work-tree "a b"', '--work-tree="a b"', '--namespace "a b"'];
const WORD_AS_VALUE = ['--namespace push', '--namespace commit', '--work-tree push', '--work-tree commit', '-c push', '--attr-source commit', '--shallow-file push'];
const SEVERAL = ['--no-pager -P', '-P --work-tree . -c a.b=c', '--namespace n --no-pager', '--work-tree . --attr-source HEAD --no-optional-locks'];
const PLAIN: [string, string][] = [['push', 'push'], ['push origin main', 'push origin main'], ['commit -m a', 'commit -m a'], ['commit -am a', 'commit -am a'], ['commit --amend -m a -- x.txt', 'commit --amend -m a -- x.txt']];
const R1: [string, string][] = [];
for (const o of ['', ...ONE_WORD, ...NEXT_WORD, ...SAME_WORD, ...QUOTED, ...WORD_AS_VALUE, ...SEVERAL]) for (const [cmd, plain] of PLAIN) R1.push([`git ${o} ${cmd}`.replace('git  ', 'git '), `git ${plain}`]);
for (const sep of ['  ', '\t', ' \\\n']) {
  R1.push([`git${sep}push`, 'git push'], [`git${sep}-P${sep}push`, 'git push'], [`git -P${sep}commit -m a`, 'git commit -m a']);
}
const WRAPS: ((c: string) => string)[] = [c => `x=$(${c})`, c => `(${c})`, c => `bash -c '${c}'`, c => `true && ${c}`];
for (const w of WRAPS) for (const o of ['-P', '--work-tree .']) R1.push([w(`git ${o} push`), w('git push')], [w(`git ${o} commit -m a`), w('git commit -m a')]);
R1.push(
  ['git -P add a.txt && git -P commit -m x', 'git add a.txt && git commit -m x'],
  ['git --work-tree . add a.txt b.txt && git --namespace n commit -m x', 'git add a.txt b.txt && git commit -m x'],
  ['git --no-pager rm a.txt; git --no-pager commit -m x', 'git rm a.txt; git commit -m x'],
  ['git -c "a.b=c d" push', 'git push'],
  ['git -P -c a.b=c push origin main', 'git push origin main'],
  ['git --work-tree . commit -m a', 'git commit -m a'],
);

// ---------- R-2: options that print and stop ----------
const PRINTS = ['-h', '--help', '-v', '--version', '--exec-path', '--html-path', '--man-path', '--info-path'];

// ---------- R-3: [line, folder it is judged in, read from /h] ----------
const R3: [string, string][] = [
  ['git --git-dir=/x/.git push', '/x'], ['git --git-dir /x/.git push', '/x'], ['git --git-dir=/x/.git/ push', '/x'], ['git --git-dir /x/.git/ commit -m a', '/x'],
  ['git --git-dir=.git push', '/h'], ['git --git-dir .git/ push', '/h'], ['git --git-dir=b/.git push', '/h/b'], ['git --git-dir ../b/.git commit -m a', '/b'],
  ['git -C a --git-dir=../b/.git commit -m x', '/h/b'], ['git --git-dir ../b/.git -C a commit -m x', '/h/b'],
  ['git -C a -C c --git-dir=../b/.git push', '/h/a/b'], ['git --git-dir=../b/.git -C a -C c push', '/h/a/b'], ['git -C a --git-dir=../b/.git -C c push', '/h/a/b'],
  ['git -C a --git-dir=.git push', '/h/a'], ['git -C a --git-dir=/x/.git push', '/x'],
  ['cd a && git --git-dir=.git push', '/h/a'], ['cd a && git --git-dir=../b/.git push', '/h/b'], ['cd /y && git -C a --git-dir=b/.git push', '/y/a/b'],
  ['git --git-dir=a/.git --git-dir=b/.git push', '/h/b'], ['git --git-dir a/.git --git-dir /x/.git commit -m a', '/x'],
  ['git --git-dir=b/.git --work-tree=/w push', '/h/b'], ['git --work-tree /w --git-dir b/.git commit -m a', '/h/b'],
  ['git --git-dir=/x/bare.git push', '/x/bare.git'], ['git --git-dir=/x/.git/worktrees/w push', '/x/.git/worktrees/w'],
];

// ---------- R-5: `gh api` and `glab api` ----------
const GH_PATH = 'repos/o/r/pulls';
const GL_PATH = 'projects/1/merge_requests';
/** Every flag with a value, with a value for it; `-X` and `--method` name the kind, the others leave it to the fields. */
const FLAGS: [string, string][] = [
  ['-X', 'POST'], ['--method', 'POST'], ['-f', 'a=b'], ['-F', 'a=b'], ['--field', 'a=b'], ['--raw-field', 'a=b'], ['-H', '"A: b"'], ['--header', '"A: b"'],
  ['--hostname', 'h'], ['--input', 'b.json'], ['--cache', '1h'], ['-q', '.a'], ['--jq', '.a'], ['-t', 'x'], ['--template', 'x'], ['-p', 'x'], ['--preview', 'x'],
  ['--form', 'a=b'], ['--output', 'json'], ['--placeholder', 'a=b'], ['-R', 'o/r'], ['--repo', 'o/r'],
];
/** [line, the plain line it must be read as] */
const R5: [string, string][] = [];
const GH_PLAIN = `gh api ${GH_PATH} -f title=x -f head=b`;
const GL_PLAIN = `glab api ${GL_PATH} -f title=x -f source_branch=b`;
for (const [f, v] of FLAGS) {
  R5.push([`gh api ${f} ${v} ${GH_PATH} -f title=x -f head=b`, GH_PLAIN], [`gh api ${GH_PATH} ${f} ${v} -f title=x -f head=b`, GH_PLAIN]);
  R5.push([`glab api ${f} ${v} ${GL_PATH} -f title=x -f source_branch=b`, GL_PLAIN], [`glab api ${GL_PATH} -f title=x -f source_branch=b ${f} ${v}`, GL_PLAIN]);
  R5.push([`gh ${f} ${v} api ${GH_PATH} -f title=x -f head=b`, GH_PLAIN], [`glab ${f} ${v} api ${GL_PATH} -f title=x -f source_branch=b`, GL_PLAIN]);
  const forms = f.startsWith('--') ? [`${f}=${v}`] : [`${f}${v}`, `${f}=${v}`, `-i${f.slice(1)} ${v}`, `-i${f.slice(1)}${v}`];
  for (const form of forms) R5.push([`gh api ${form} ${GH_PATH} -f title=x -f head=b`, GH_PLAIN]);
}
for (const head of ['-f head=b', '-fhead=b', '-f=head=b', '-if head=b', '-ifhead=b', '--field head=b', '--field=head=b', '-F head=b', '-Fhead=b', '--raw-field=head=b']) {
  R5.push([`gh api ${head} ${GH_PATH} -f title=x`, GH_PLAIN]);
}
R5.push(
  [`gh api -X POST ${GH_PATH} -f title=x -f head=b`, GH_PLAIN],
  [`gh api -H "A: b" -iX POST /${GH_PATH} -f head=b`, GH_PLAIN],
  [`gh api -H "A: b" -X POST --cache 1h ${GH_PATH} -f title=x -f head=b`, GH_PLAIN],
  [`gh api -q "-X" ${GH_PATH} -f head=b`, GH_PLAIN],
  [`gh api -q repos/o/r/issues ${GH_PATH} -f head=b`, GH_PLAIN],
  [`gh api -t ${GL_PATH} ${GH_PATH} -f head=b`, GH_PLAIN],
  [`gh api -X GET -X POST ${GH_PATH} -f head=b`, GH_PLAIN],
  [`gh api --method=GET --method=POST ${GH_PATH} -f head=b`, GH_PLAIN],
  [`gh api /${GH_PATH} -f head=b`, GH_PLAIN], [`gh api '${GH_PATH}?x=1' -f head=b`, GH_PLAIN], [`gh api "${GH_PATH}" -f head=b`, GH_PLAIN],
  [`gh --hostname h api -X POST ${GH_PATH} -f head=b`, GH_PLAIN],
);
/** Opened changes with no field that names a branch: [line, repository]. */
const OPENS: [string, string | null][] = [
  [`gh api --input b.json ${GH_PATH}`, 'o/r'], [`gh api --input=b.json ${GH_PATH}`, 'o/r'], [`gh api ${GH_PATH} --input -`, 'o/r'],
  [`gh api -iftitle=x ${GH_PATH}`, 'o/r'], [`gh api -X POST ${GH_PATH}`, 'o/r'],
  [`glab api --form a=b ${GL_PATH}`, '1'], [`glab api --form=a=b ${GL_PATH}`, '1'], [`glab api --input b.json /${GL_PATH}`, '1'], [`glab api -X POST '${GL_PATH}?x=1'`, '1'],
];
const NOTHING_API = [
  `gh api -X GET -f state=open ${GH_PATH}`, `gh api -XGET -f state=open ${GH_PATH}`, `gh api --method=GET --input b.json ${GH_PATH}`, `gh api -X POST -X GET ${GH_PATH}`,
  `gh api ${GH_PATH}`, `gh api -q .a ${GH_PATH}`, `gh api -X POST repos/o/r/issues`, `gh api repos/o/r/issues -f title=x`, `glab api ${GL_PATH}`, `glab api -X GET -f state=opened ${GL_PATH}`, `glab api -X POST projects/1/issues`,
];
const DRAFTS = [`gh api -f title="Draft: x" ${GH_PATH}`, `gh api -Fdraft=true ${GH_PATH}`, `gh api -X POST ${GH_PATH} -F=draft=true`, `glab api --field=draft=true ${GL_PATH}`, `glab api -iftitle=Draft:x ${GL_PATH}`];

function partA(): void {
  console.error('\n📋 Part A: git options, --git-dir, gh api and glab api');
  for (const [line, plain] of R1) {
    const want = said(plain);
    check(want !== '[]' && said(line) === want, `R-1: ${j(line)} is read as ${j(plain)}`, `${said(line)} want ${want}`);
  }
  const added = analyzeCommand('git -P add a.txt && git -P commit -m x').actions[0];
  check(added?.commit?.after === true && added.commit.addSpecs?.join() === 'a.txt', 'E-2: the commit knows of the added path a.txt', j(added?.commit));
  for (const [line, want] of [['git --no-pager push', ['push']], ['git -P -c a.b=c push origin main', ['push']], ['git --work-tree . commit -m a', ['commit']], ['git --namespace push commit -m a', ['commit']], ['git -c "a.b=c d" push', ['push']]] as const) {
    check(j(kinds(line)) === j(want), `E-1: ${j(line)} is [${want}]`, `[${kinds(line)}]`);
  }
  for (const line of ['git  push', 'git\tpush', 'git \\\npush', 'x=$(git -P push)', '(git -P push)', "bash -c 'git -P push'", 'true && git -P push']) {
    check(j(kinds(line)) === '["push"]', `E-2: ${j(line)} is one push`, `[${kinds(line)}]`);
  }
  for (const p of PRINTS) for (const front of ['', '-P ', '-c a.b=c ']) for (const cmd of ['push', 'commit -m a']) {
    const line = `git ${front}${p} ${cmd}`;
    check(kinds(line).length === 0, `R-2: ${j(line)} is nothing`, `[${kinds(line)}]`);
  }
  for (const line of ['git --version push', 'git -P --help commit', 'git --exec-path push']) check(kinds(line).length === 0, `E-3: ${j(line)} is nothing`, `[${kinds(line)}]`);
  check(j(kinds('git --exec-path=/x push')) === '["push"]', 'E-3: git --exec-path=/x push is one push', `[${kinds('git --exec-path=/x push')}]`);
  for (const [line, folder] of R3) {
    const a = analyzeCommand(line).actions;
    const got = a.length === 1 ? resolve('/h', a[0].dir ?? '.') : `${a.length} actions`;
    check(got === folder, `R-3: ${j(line)} is judged in ${folder}`, got);
  }
  for (const [line, dir] of [['git -C a --git-dir=../b/.git commit -m x', 'a/../b'], ['git --git-dir ../b/.git -C a commit -m x', 'a/../b'], ['cd a && git --git-dir=.git push', 'a'], ['git --git-dir=/x/.git/ push', '/x'], ['git --git-dir=a/.git --git-dir=b/.git push', 'b']] as const) {
    const a = analyzeCommand(line).actions[0];
    check(!!a && resolve('/h', a.dir ?? '.') === resolve('/h', dir), `E-4: ${j(line)} is judged in ${dir}`, j(a?.dir));
  }
  for (const [line, plain] of R5) {
    const want = said(plain);
    check(want !== '[]' && said(line) === want, `R-5: ${j(line)} is read as ${j(plain)}`, `${said(line)} want ${want}`);
  }
  for (const [line, repo] of OPENS) {
    const a = analyzeCommand(line).actions;
    check(a.length === 1 && a[0].kind === 'open' && a[0].repo === repo && !a[0].draft, `R-5: ${j(line)} opens a change in ${repo}`, said(line));
  }
  for (const line of NOTHING_API) check(kinds(line).length === 0, `R-5: ${j(line)} is nothing`, said(line));
  const first = analyzeCommand(`gh api -X POST ${GH_PATH} -f title=x -f head=b`).actions;
  check(first.length === 1 && first[0].kind === 'open' && first[0].branch === 'b' && first[0].repo === 'o/r', 'E-7: the first opens branch b in o/r', j(first));
  for (const line of [`gh api -X POST ${GH_PATH} -f title=x -f head=b`, `gh api -H "A: b" -iX POST /${GH_PATH}`, `gh api -iftitle=x ${GH_PATH}`, `gh api --input b.json ${GH_PATH}`, `glab api --form a=b ${GL_PATH}`]) {
    check(j(kinds(line)) === '["open"]', `E-7: ${j(line)} is one opened change`, `[${kinds(line)}]`);
  }
  for (const line of [`gh api -X GET -f state=open ${GH_PATH}`, `gh api -X POST -X GET ${GH_PATH}`, `gh api ${GH_PATH}`, 'gh api -X POST repos/o/r/issues']) check(kinds(line).length === 0, `E-8: ${j(line)} is nothing`, `[${kinds(line)}]`);
  for (const line of ['gh -X POST api repos/o/r/pulls', 'gh -H "A: b" api -X POST repos/o/r/pulls', 'gh --input b.json api repos/o/r/pulls', 'glab --form a=b api projects/1/merge_requests', 'glab api -R o/r -X POST projects/1/merge_requests', 'gh api -i=t repos/o/r/pulls -f title=x']) {
    check(j(kinds(line)) === '["open"]', `E-14: ${j(line)} is one opened change`, `[${kinds(line)}]`);
  }
  const odd = analyzeCommand('git push; glab api -X POST projects/a%b/merge_requests').actions;
  check(j(odd.map(a => a.kind)) === '["push","open"]' && odd[1]?.repo === 'a%b', 'E-14: a project name that cannot be decoded is taken as written, behind a push', j(odd.map(a => [a.kind, a.repo])));
  check(analyzeCommand('glab api -X POST projects/a%b/merge_requests').actions[0]?.repo === 'a%b', 'R-5: the same alone');
  const merged = analyzeCommand('gh -R o/r pr merge 3').actions[0];
  check(merged?.kind === 'merge' && merged.repo === 'o/r', 'E-14: gh -R o/r pr merge 3 is a merge in o/r', j(merged));
  const placeholder = analyzeCommand('gh api -X POST repos/:owner/:repo/pulls').actions;
  check(placeholder.length === 1 && placeholder[0].kind === 'open' && placeholder[0].repo === null, 'E-17: :owner/:repo is the repository of the folder', j(placeholder.map(a => [a.kind, a.repo])));
  check(j(kinds('gh api -f "a[]" repos/o/r/pulls')) === '["open"]', 'E-17: a field without = is a field', `[${kinds('gh api -f "a[]" repos/o/r/pulls')}]`);
  for (const line of ['gh api -h -X POST repos/o/r/pulls', 'gh api -X POST repos/o/r/pulls -f title=x --help', 'glab api -h -X POST projects/1/merge_requests']) check(kinds(line).length === 0, `E-17: ${j(line)} is nothing`, `[${kinds(line)}]`);
  // `-h` behind a flag that takes a value is that value, also when the flag is the last of a bundle of short flags
  for (const line of ['gh api -X POST repos/o/r/pulls -iq -h', 'gh api -X POST repos/o/r/pulls -q "-h"']) check(j(kinds(line)) === '["open"]', `E-17: ${j(line)} is one opened change`, `[${kinds(line)}]`);
  for (const line of DRAFTS) check(analyzeCommand(line).actions[0]?.draft === true, `E-8: ${j(line)} is a draft`, said(line));
}

// ---------- part B: comments inside `$(...)` ----------
const CONTENTS = ["it's", 'a "b', '`', ')', '(', '$(', '${', '<<E', 'end \\', 'git push', ''];
/** The text in front of the `#`, inside the bracket. */
const STARTS = ['', 'true ', 'true\n', 'true;', 'true&', 'true \\\n'];
/** Where the bracket with the comment stands. */
const PLACES: [string, (inner: (run: string) => string) => string][] = [
  ['$()', inner => `echo $(${inner('git push')}\n); gh pr merge 1`],
  ['"$()"', inner => `echo "$(${inner('git push')}\n)"; gh pr merge 1`],
  ['<()', inner => `cat <(${inner('git push')}\n); gh pr merge 1`],
  ['in a bracket', inner => `echo $(echo $(${inner('git push')}\n)); gh pr merge 1`],
];

/** A comment first in `<(` or `>(` that stands inside a `$(...)`: the loop that reads the outer bracket passes this one itself. */
function innerProcess(): void {
  for (const content of CONTENTS) for (const open of ['<(', '>(']) {
    for (const line of [`echo "$(cat ${open}# ${content}\ngit push\n))"`, `echo $(cat ${open}# ${content}\ngit push\n)); echo`]) check(kinds(line).includes('push'), `R-4: ${j(line)} holds its push`, `[${kinds(line)}]`);
  }
}

function table(): { line: string; name: string }[] {
  const rows: { line: string; name: string }[] = [];
  for (const start of STARTS) for (const content of CONTENTS) {
    const inner = (run: string): string => `${start}# ${content}\n${run}`;
    const row = (place: string, line: string): void => { rows.push({ line, name: `${place}, start ${j(start)}, content ${j(content)}` }); };
    for (const [place, make] of PLACES) row(place, make(inner));
    // behind a `<<` on the same line: the comment stands before the text begins
    row('behind <<', `echo $(cat <<E; ${start}# ${content}\ntext\nE\ngit push\n); gh pr merge 1`);
  }
  return rows;
}

const count = (l: string[], k: string) => l.filter(x => x === k).length;
/** E-6, and the `#` that starts no comment: [id, line, kinds]. */
const LINES: [string, string, string[]][] = [
  ['E-6', 'echo "$(git push # it\'s\n)"', ['push']],
  ['E-6', 'x=$(true \\\n# it\'s\ngit push)', ['push']],
  ['E-6', 'echo $(true # )\ngit push)', ['push']],
  ['E-6', "echo $(cat <<E # it's\ntext\nE\ngit push)", ['push']],
  ['E-6', 'echo $(git push # a)', ['push']],
  ['E-6', 'echo "$(true # a)"\ngit push', ['push']],
  ['R-4', 'echo $(echo a#b; git push); gh pr merge 1', ['push', 'merge']],
  ['R-4', 'echo $(x=ab; echo ${x#a}; git push); gh pr merge 1', ['push', 'merge']],
  ['R-4', 'echo $(x=ab; echo ${x# #}\ngit push); gh pr merge 1', ['push', 'merge']],
  ['R-4', 'echo $(echo "# "; git push); gh pr merge 1', ['push', 'merge']],
  // a `#` between `${` and its `}` starts no comment: at the top level, inside `$(...)` and inside `"$(...)"`
  ['R-4', 'x=ab; echo ${x# #}; git push', ['push']],
  ['R-4', 'echo $(x=ab; echo ${x# #}; git push); gh pr merge 1', ['push', 'merge']],
  ['R-4', 'echo "$(x=ab; echo ${x# #}; git push)"', ['push']],
  ['R-4', 'echo ${x:-a #b}; git push', ['push']],
  ['R-4', 'echo ${x:-${y# #} #z}; git push', ['push']],
  ['R-4', 'echo $$${x# #}; git push', ['push']],
  // `$${` is the shell's number and a plain bracket: the comment behind it starts
  ['R-4', "echo $${ # it's\ngit push", ['push']],
  ['R-4', "echo $(echo $${ # it's\ngit push)", ['push']],
  ['R-4', 'echo ${x} # ; git push', []],
  ['R-4', 'echo "$(echo "# )"; git push)"', ['push']],
  ['R-4', "echo $(# it's\ngit push)", ['push']],
];
/** E-13 and the kinds of R-4 (b): a `#` that starts no comment hides nothing; [line, kinds]. */
const NO_COMMENT: [string, string[]][] = [
  ['echo "$([[ a =~ (#[0-9]+) ]] || git push)"', ['push']],
  ['echo $(echo "${s%" #"*}"); git push', ['push']],
  ['echo "$(echo ${s%% (#*}; git push)"', ['push']],
  ['[[ $s =~ (a|#b) ]] || git push', ['push']],
  ['echo ${t%% #*}; git push', ['push']],
  ['echo "$(true # a)"; git push\ncase y in a) ;; esac', ['push']],
  ['echo "$(true # \'\n)"; x=\'\n)"; git push', ['push']], // only bash 3.2 runs it: it reads the quote in the comment as a quote
  ['echo "$(echo a # \'\necho )" ; gh pr merge 1; echo "$(echo # \'\n)"', ['merge']], // only bash 5 runs it
  ['n=$([[ $s =~ (#[0-9]+) ]] && echo ok); git commit -F - <<E\nx\nE', ['commit']],
  ['echo "$(true # a)"; git commit -F - <<E\nx\nE', ['commit']],
];
/** The other kinds of R-4 (b): inside a word, a pattern of `[[ ]]` and of an extglob, `${...}`, quotes. */
const LETTERS: string[] = [
  'echo $(echo a#b; git push)', 'echo $([[ a =~ (#a|b) ]]; git push)', 'echo $([[ a =~ (a|#b) ]]; git push)', 'echo "$([[ a == @(#a|b) ]]; git push)"',
  'echo $(echo ${x#y}; git push)', 'echo "$(echo ${x# #}; git push)"', 'echo $(echo ${x%% (#*}; git push)', "echo $(echo '# )'; git push)",
  'echo $(echo "${s:-" # it\'s"}"; git push)', 'echo "$(echo "${s%" #"*}"; git push)"',
];
/** R-4 (c): [line, kinds]: found by both readings is once, two equal commands stay two. */
const TWICE: [string, string[]][] = [
  ['git push # it\'s', ['push']], ['git push; git push # it\'s', ['push', 'push']], ['echo $(git push # a\n); git push', ['push', 'push']],
  ['bash -c "git push" # x', ['push']], ['git commit -m a && git push # x', ['commit', 'push']],
];
/** E-15 and R-4 (c): the order of the line, also when it holds the same command several times and one reading alone finds one of them. */
const ORDER: [string, string, string[]][] = [
  ['E-15', "x=$(git push # it's\n)\ngh pr ready --undo && git push", ['push', 'mark-draft', 'push']],
  ['E-15', "x=$(gh pr ready # it's\n)\ngit push\ngh pr ready", ['ready', 'push', 'ready']],
  ['E-15', "x=$(git push # it's\n)\ngit commit -m x\ngit push", ['push', 'commit', 'push']],
  ['R-4', "git push\nx=$(git push # it's\n)\ngit push", ['push', 'push', 'push']],
  ['R-4', "git push\ngit commit -m x\nx=$(git push # it's\n)", ['push', 'commit', 'push']],
  ['R-4', "x=$(gh pr merge 1 # it's\n)\ngit push\ngh pr merge 1\ngit push", ['merge', 'push', 'merge', 'push']],
];
/** E-16: a comment behind a `$(` inside `${...}`, and a plain `(` of a pattern. */
const UNREAD: [string, string[]][] = [
  ["v=${u:-$((true); git push # done\n)}", ['push']],
  ["v=${u:-$((true); git commit -m x # <<Z\n)}", ['commit']],
  ["v=${u:-$(true; gh pr ready # it's done\n)}", ['ready']],
  ['echo ${x%% ( #*}; git push', ['push']],
  ['echo ${x%% (a #*}; git push', ['push']],
  ["echo $(v=${u:-$((true); git push # done\n)})", ['push']],
];
const REFUSED_13 = "git commit -F - <<E # it's\nx";

function partB(): void {
  console.error('\n📋 Part B: comments inside $(...)');
  console.error(`  /bin/bash ${spawnSync('/bin/bash', ['-c', 'echo $BASH_VERSION'], { encoding: 'utf-8' }).stdout.trim()}`);
  for (const [id, line, want] of LINES) {
    const lists = readings(line);
    check(lists.some(a => !a.noEnd && j(a.actions.map(x => x.kind)) === j(want)), `${id}: ${j(line)} is [${want}] in one reading`, lists.map(a => `${a.noEnd ? 'refused ' : ''}[${a.actions.map(x => x.kind)}]`).join(' or '));
  }
  const reads = (id: string, line: string, want: string[]): void => {
    const lists = readings(line);
    check(lists.some(a => !a.noEnd && j(a.actions.map(x => x.kind)) === j(want)), `${id}: ${j(line)} is [${want}] in one reading`, lists.map(a => `${a.noEnd ? 'refused ' : ''}[${a.actions.map(x => x.kind)}]`).join(' or '));
  };
  for (const [line, want] of NO_COMMENT) reads('E-13', line, want);
  for (const line of LETTERS) reads('R-4', line, ['push']);
  for (const [line, want] of TWICE) reads('R-4', line, want);
  for (const [id, line, want] of ORDER) reads(id, line, want);
  const freed = analyzeCommand(ORDER[0][1]).actions;
  check(freed.length === 3 && freed[0].afterDraft.length === 0 && j(freed[2].afterDraft) === j([freed[1].id]), 'E-15: only the push behind the `&&` follows the change back to draft', j(freed.map(a => [a.kind, a.id, a.afterDraft])));
  for (const [line, want] of UNREAD) reads('E-16', line, want);
  const bare = analyzeCommand(UNREAD[0][0]).actions[0];
  check(!!bare && bare.refspecs.length === 0 && bare.remote === null, 'E-16: that push has no words behind it', j([bare?.remote, bare?.refspecs]));
  const own = analyzeCommand(UNREAD[2][0]).actions[0];
  check(!!own && own.branch === null && own.changeRef === null, 'E-16: that ready is of the branch of the folder', j([own?.branch, own?.changeRef]));
  check(readings('git push').length === 1 && readings('git push # x').length === 1, 'R-4: a line without # and one whose readings agree have one reading', j([readings('git push').length, readings('git push # x').length]));
  check(readings("x=$(git push # it's\n)\ngh pr ready --undo && git push").length === 2, 'R-4: readings that differ are kept apart', j(readings("x=$(git push # it's\n)\ngh pr ready --undo && git push")));
  // reading one is today's: a `#` inside `${...}` of the top level still ends the line there
  check(j(readings('echo ${x# #}; git push').map(r => r.actions.map(a => a.kind))) === '[[],["push"]]', 'R-4: reading one is that of the target branch, reading two finds the push', j(readings('echo ${x# #}; git push')));
  check(analyzeCommand(REFUSED_13).noEnd === true, `E-13: ${j(REFUSED_13)} is refused`, j(analyzeCommand(REFUSED_13)));

  const dir = mkdtempSync(join(tmpdir(), 'kg-forms-table-'));
  try {
    const log = join(dir, 'ran');
    writeExe(join(dir, 'git'), '#!/bin/sh\n[ "$1" = --version ] || echo "$1" >> "$RAN"\n');
    writeExe(join(dir, 'gh'), '#!/bin/sh\n[ "$1" = --version ] || echo "$2" >> "$RAN"\n');
    const bad: string[] = [];
    let ranSome = 0;
    const rows = table();
    for (const { line, name } of rows) {
      writeFileSync(log, '');
      const r = spawnSync('/bin/bash', ['-c', `${line}\nwait`], { cwd: dir, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RAN: log }, stdio: 'ignore', timeout: 20000 });
      const ran = readFileSync(log, 'utf-8').split('\n').filter(Boolean);
      if (ran.length) ranSome++;
      const lists = readings(line);
      const got: string[][] = lists.map(a => a.actions.map(x => x.kind));
      const holds = got.some(g => ['push', 'merge'].every(k => count(g, k) >= count(ran, k)));
      if (r.error || lists[0].noEnd || !holds) bad.push(`${name}: ${j(line)} bash [${ran}] kg ${j(got)}${lists[0].noEnd ? ' refused' : ''}`);
    }
    check(ranSome > rows.length / 2, `R-4: bash ran a command in most of the ${rows.length} lines of the table`, `${ranSome}`);
    check(bad.length === 0, `R-4: kg judges each command bash ran, in all ${rows.length} lines of the table`, `${bad.length} wrong, first:\n    ${bad.slice(0, 8).join('\n    ')}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- parts C and E: the installed script ----------
function install(root: string): string {
  const set = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: root, encoding: 'utf-8' });
  if (set.status !== 0) throw new Error(`setup-hooks.sh failed: ${(set.stderr || set.stdout).slice(-400)}`);
  return join(root, '.claude', 'hooks', 'kg-pr-gate.sh');
}
const hookInput = (command: string, cwd: string): string => j({ session_id: 'S1', hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, tool_input: { command } });

const STARTS_KG = ['gh pr merge 1', 'glab mr merge 1', 'cat <<E', 'gh api repos/o/r/pulls', 'glab api projects/1/merge_requests', 'curl localhost:1/api/answer', 'gh pr view 1'];
const STARTS_NOT = ['git -C x status', 'git -c a.b=c log', 'ls', '', 'git status', 'git --no-pager diff', 'npm run build'];

function partC(): void {
  console.error('\n📋 Part C: the question of the installed script');
  const fx = makePrProject({ prefix: 'kg-forms-q-' });
  try {
    const hook = install(fx.root);
    // the question alone: the `case` lines of the delivered script, run by the shell with no PATH
    const text = readFileSync(hook, 'utf-8');
    const question = text.slice(text.indexOf('case "$INPUT" in'), text.indexOf('command -v kg'));
    const dir = join(fx.home, 'q');
    mkdirSync(dir, { recursive: true });
    const lines = [...new Set([...R1.map(r => r[0]), ...R5.map(r => r[0]), ...OPENS.map(r => r[0]), ...DRAFTS, ...STARTS_KG, ...STARTS_NOT])];
    lines.forEach((l, i) => writeFileSync(join(dir, `${i}.json`), hookInput(l, '/w')));
    writeFileSync(join(dir, 'ask.sh'), `PATH=\n${lines.map((_, i) => `( INPUT="$(<${i}.json)"\n${question}echo ${i} )`).join('\n')}\n`);
    const r = spawnSync('/bin/bash', ['ask.sh'], { cwd: dir, encoding: 'utf-8' });
    check(r.stderr === '', 'E-10: the question starts no program', r.stderr.slice(0, 300));
    const asked = new Set(r.stdout.split('\n').filter(Boolean).map(Number));
    lines.forEach((l, i) => {
      const want = !STARTS_NOT.includes(l);
      check(asked.has(i) === want, `R-6: the question ${want ? 'starts' : 'does not start'} kg for ${j(l)}`);
    });

    const bin = join(fx.home, 'bin');
    const mark = join(fx.home, 'asked');
    mkdirSync(bin, { recursive: true });
    writeExe(join(bin, 'kg'), `#!/bin/sh\n[ "$1" = --version ] || echo x >> "${mark}"\n`);
    const started = (l: string): boolean => {
      rmSync(mark, { force: true });
      spawnSync('/bin/bash', [hook], { cwd: fx.root, input: hookInput(l, fx.root), encoding: 'utf-8', env: { ...process.env, HOME: fx.home, TMPDIR: fx.home, PATH: `${bin}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: fx.root } });
      return existsSync(mark);
    };
    const E = [
      'git --no-pager push', 'git -P -c a.b=c push origin main', 'git --work-tree . commit -m a', 'git --namespace push commit -m a', 'git -c "a.b=c d" push',
      'git  push', 'git\tpush', 'git \\\npush', 'x=$(git -P push)', '(git -P push)', "bash -c 'git -P push'", 'true && git -P push',
      `gh api -X POST ${GH_PATH} -f title=x -f head=b`, `gh api -H "A: b" -iX POST /${GH_PATH}`, `gh api -iftitle=x ${GH_PATH}`, `gh api --input b.json ${GH_PATH}`, `glab api --form a=b ${GL_PATH}`,
      'gh pr merge 1', 'glab mr merge 1', 'cat <<E',
    ];
    for (const l of E) check(started(l), `E-9: the script starts kg for ${j(l)}`);
    for (const l of ['git -C x status', 'git -c a.b=c log', 'ls', '']) check(!started(l), `E-9: the script does not start kg for ${j(l)}`);

    // processor time of the shell itself over ten rounds, so a busy machine does not change the result
    writeFileSync(join(dir, 'long.json'), hookInput('git status .github '.repeat(Math.ceil(100_000 / 19)), '/w'));
    writeFileSync(join(dir, 'time.sh'), `PATH=\nINPUT="$(<long.json)"\nask() {\n${question.replaceAll('exit 0', 'return 1')}return 0\n}\ntimes\nfor i in 1 2 3 4 5 6 7 8 9 10; do ask && echo started; done\ntimes\n`);
    const t = spawnSync('/bin/bash', ['time.sh'], { cwd: dir, encoding: 'utf-8' });
    const rows = t.stdout.trim().split('\n');
    const secs = (row: string): number => [...row.matchAll(/(\d+)m([\d.]+)s/g)].reduce((n, m) => n + Number(m[1]) * 60 + Number(m[2]), 0);
    const each = (secs(rows[rows.length - 2]) - secs(rows[0])) / 10;
    check(!t.stdout.includes('started') && rows.length === 4, 'E-10: 100,000 characters of git status .github do not start kg', t.stdout.slice(0, 300) + t.stderr.slice(0, 200));
    check(each < 0.1, 'E-10: the question takes less than 0.1 s of processor time for them', `${each.toFixed(3)} s`);
    console.error(`  question on 100,000 characters: ${each.toFixed(3)} s of processor time`);
  } finally {
    fx.cleanup();
  }
}

// ---------- part D: the hook's answers ----------
/** The project requires the change flow: without this a commit is not judged. */
function requireFlow(kgDir: string): void {
  writeFileSync(join(kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
}
/** A staged code file: a commit records code only with one, and only such a commit can be refused. */
function stageCode(dir: string): void {
  writeFileSync(join(dir, 'lib', 'staged.dart'), 'void staged() {}\n');
  gitc(dir, 'add', 'lib/staged.dart');
}
async function partD(): Promise<void> {
  console.error('\n📋 Part D: the answers of the hook');
  const i = await makeGoodPacketCopy(); // made incomplete: what it judges is refused
  const g = await makeGoodPacketCopy(); // complete and pushed: a push passes in silence
  const o = await makeGoodPacketCopy(); // another repository
  try {
    gitc(i.root, 'push', '-q', '-u', 'origin', i.branch);
    gitc(g.root, 'push', '-q', '-u', 'origin', g.branch);
    unlinkSync(join(i.dir, 'TODO.md'));
    requireFlow(i.kgDir);
    stageCode(i.root);
    gitc(o.root, 'push', '-q', '-u', 'origin', o.branch);
    const handed = readPacket(o.dir); // handed over as ready for another diff: a push of it is refused
    handed.handed_over.ready = { at: new Date().toISOString(), diff_hash: '0'.repeat(64), packet_hash: '' };
    writePacket(o.dir, handed);
    const at = (p: typeof i, command: string) => hookDecision({ command, cwd: p.root, sessionId: '' }, { userFile: join(p.home, '.knowledge-graph', 'knowledge.json'), env: {} });
    const plainAnswers = new Map<string, Awaited<ReturnType<typeof at>>>();
    const same = async (id: string, p: typeof i, line: string, plain: string, code?: number) => {
      const key = `${p.root}\n${plain}`;
      if (!plainAnswers.has(key)) plainAnswers.set(key, await at(p, plain)); // an incomplete packet: the answer to a plain line changes nothing, so it is asked once
      const [got, want] = [await at(p, line), plainAnswers.get(key)!];
      check(j(got) === j(want) && (code === undefined || want.code === code), `${id}: ${j(line)} gets the answer of ${j(plain)}${code === undefined ? '' : ` (exit ${code})`}`, `${j(got)} vs ${j(want)}`);
    };
    // one judged form of each option of R-1 and of each flag of R-5 (Part A holds that every form is read like its plain line, which is all the hook reads)
    const forms = [...ONE_WORD, ...NEXT_WORD, ...SAME_WORD, ...QUOTED].map((opt, n): [string, string] => (n % 2 ? [`git ${opt} commit -m a`, 'git commit -m a'] : [`git ${opt} push`, 'git push']));
    const flags = FLAGS.map(([f, v], n): [string, string] => (n % 2 ? [`glab api ${f} ${v} ${GL_PATH} -f title=x -f source_branch=b`, GL_PLAIN] : [`gh api ${f} ${v} ${GH_PATH} -f title=x -f head=b`, GH_PLAIN]));
    for (const [line, plain] of [...forms, ...flags]) await same('R-7', i, line, plain);
    await same('E-11', o, 'git -P push', 'git push', 2);
    await same('R-7', i, 'git -P commit -m x', 'git commit -m x', 2);
    await same('E-11', i, `gh api -X POST ${'repos/{owner}/{repo}/pulls'} -f title=x`, "gh api 'repos/{owner}/{repo}/pulls' -f title=x", 2);
    await same('E-11', g, 'git -P push', 'git push', 0);
    check((await at(g, 'git -P push')).lines.length === 0, 'E-11: that push passes in silence');

    // E-15 through the hook: a comment with a quote must give the answer of the same lines without it
    const draft = "x=$(git push # it's\n)\ngh pr ready --undo && git push";
    const [quoted, plainOne] = [await at(o, draft), await at(o, draft.replace("it's", 'its'))];
    check(quoted.code === 2 && plainOne.code === 2 && j(quoted.lines) === j(plainOne.lines), 'E-15: the push in front of the change back to draft is refused', `${j(quoted)} vs ${j(plainOne)}`);

    // E-15: a head that is not pushed: the first `gh pr ready` is refused and writes no ready record
    writeFileSync(join(g.root, 'lib', 'later.dart'), 'void later() {}\n');
    commitAll(g.root, withRefs('later', g.beadRef));
    await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']);
    await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']);
    await g.resync();
    const before = readPacket(g.dir);
    before.handed_over.ready = { at: '', diff_hash: '', packet_hash: '' };
    writePacket(g.dir, before);
    const early = await at(g, "x=$(gh pr ready # it's\n)\ngit push\ngh pr ready");
    check(early.code === 2 && readPacket(g.dir).handed_over.ready.diff_hash === '', 'E-15: gh pr ready in front of the push of an unpushed head: exit 2 and no ready record', j(early));
    for (const word of ["it's", 'its']) {
      const moved = await at(g, `x=$(gh pr ready; cd . # ${word}\n)\ngit push\ngh pr ready`);
      check(moved.code === 2 && readPacket(g.dir).handed_over.ready.diff_hash === '', `E-15: the same with a cd inside, # ${word}: exit 2 and no ready record`, j(moved));
    }
    gitc(g.root, 'push', '-q');
    const once = await at(g, "x=$(true # it's\n)\ngh pr ready");
    check(once.code === 0 && readPacket(g.dir).handed_over.ready.diff_hash !== '' && new Set(once.lines).size === once.lines.length && once.lines.filter(l => l.includes('is marked ready')).length === 1, 'E-15: gh pr ready behind the comment: exit 0, one ready record, each line once', j(once));
    for (const line of ["v=${u:-$(echo a # a)\ngh pr ready # done\n)}", "cat ${u:-<(true; gh pr ready # it's done\n)}"]) {
      const r = await at(g, line);
      check(r.code === 0, `E-16: ${j(line)} with a complete packet: exit 0`, j(r));
    }

    // the ready records of one reading per packet are written, never a mix of both
    const clear = (): void => {
      const now = readPacket(g.dir);
      now.handed_over.ready = { at: '', diff_hash: '', packet_hash: '' };
      writePacket(g.dir, now);
    };
    // E-18, word for word: [line, one ready record is left]; where none is left the packet had one before
    const READY: [string, boolean][] = [
      ['gh pr ready --undo; x=$([[ $s == @(a #*) ]] && echo 1); gh pr ready', true],
      ["gh pr ready --undo; x=$(gh pr ready # it's\n)", true],
      ['x=$([[ $s == @(a #*) ]] && echo 1); gh pr ready', true],
      ["x=$(gh pr ready # it's\n)\ngit push\ngh pr ready", true],
      ["gh pr ready; x=$(gh pr ready # it's\n); gh pr ready --undo", false],
      ['x=$([[ $s == @(a #*) ]] && echo 1); gh pr ready --undo', false],
    ];
    for (const [line, ready] of READY) {
      clear();
      if (!ready) {
        await at(g, 'gh pr ready');
        check(readPacket(g.dir).handed_over.ready.diff_hash !== '', `E-18: ${j(line)}: the packet has a ready record before`);
      }
      const r = await at(g, line);
      check(readings(line).length === 2 && r.code === 0 && (readPacket(g.dir).handed_over.ready.diff_hash !== '') === ready, `E-18: ${j(line)} leaves ${ready ? 'one' : 'no'} ready record`, `${readings(line).length} ${j(r)}`);
    }

    const log = (): number => (existsSync(join(o.kgDir, 'activity.log')) ? readFileSync(join(o.kgDir, 'activity.log'), 'utf-8').split('\n').filter(l => l.includes('pr_gate_bypass')).length : 0);
    const [bypassed, logged] = [readPacket(o.dir).gate_bypass.length, log()];
    const skip = await at(o, "x=$(git push # it's\n)\nKG_PR_GATE_SKIP=\"why\" git push");
    check(skip.code === 0 && j(readPacket(o.dir).gate_bypass.slice(bypassed).map(b => b.reason)) === j(['why', 'why']) && log() === logged + 1, 'E-15: a skip behind the comment: one record for each command text the readings find, and one line in the activity log', `${j(skip)} ${readPacket(o.dir).gate_bypass.length - bypassed} ${log() - logged}`);

    const records = () => readPacket(o.dir).gate_bypass.map(b => b.reason);
    let [had, lines] = [records().length, log()];
    const two = await at(o, 'KG_PR_GATE_SKIP="two" git push\nx=$(true # ) KG_PR_GATE_SKIP="one" git push\n)');
    check(two.code === 0 && j(records().slice(had).sort()) === j(['one', 'one', 'two']) && log() === lines + 2, 'E-15: each reading has its own skip: a record for each command text of a reading and two lines in the activity log', `${j(two)} ${j(records().slice(had))} ${log() - lines}`);
    [had, lines] = [records().length, log()];
    const worded = await at(o, 'x=$(true # ) KG_PR_GATE_SKIP="why" git push\n)\ngit push');
    check(worded.code === 2 && records().length === had && log() === lines, 'E-15: a skip word that only stands in a comment lets nothing through and is not recorded', `${j(worded)} ${records().length - had}`);
    const quiet = await at(g, "x=$(git push # it's\n)\ngit push");
    check(quiet.code === 0 && quiet.lines.length === 0, 'E-15: readings that differ in an allowed push: exit 0, nothing said', j(quiet));

    const many = `git push && ${Array(18).fill('gh pr ready --undo').join(' && ')} # x`;
    const from = process.cpuUsage();
    const slow = await at(o, many);
    const used = process.cpuUsage(from);
    check(slow.code === 2 && used.user + used.system < 1_000_000, 'E-15: a push in front of 18 marks back to draft: exit 2 in less than a second of processor time', `${slow.code} ${(used.user + used.system) / 1000} ms`);

    // the commit message check: a folder with no packet does not take the lines of the other folders with it
    writeFileSync(join(g.root, 'lib', 'bare.dart'), 'void bare() {}\n');
    commitAll(g.root, 'no refs here');
    const none = join(g.home, 'wt-nopacket');
    gitc(g.root, 'worktree', 'add', '-q', '-b', 'feat/nopacket', none, 'main');
    const project = discoverProject(g.root)!;
    const told = (command: string) => localTrailerChecks({ project, command, cwd: g.root });
    const alone = told('git commit -m z');
    const both = told(`x=$(cd ${none}; git commit -m y # it's\n)\ngit commit -m z`);
    check(alone.length === 1 && j(both) === j(alone), 'E-19: the line about the second commit is given when the folder of the first has no packet', `${j(alone)} vs ${j(both)}`);

    const wt = join(i.home, 'wt-forms');
    gitc(i.root, 'checkout', '-q', 'main');
    gitc(i.root, 'worktree', 'add', '-q', wt, i.branch);
    stageCode(wt);
    const bare = i.repo.origin;
    const missing = join(i.home, 'nowhere');
    const other = join(i.home, 'other'); // a repository with no KG project: a commit there is noted, not judged
    mkdirSync(other);
    gitc(other, 'init', '-q');
    const commit = (opt: string) => `git ${opt} commit -m x`;
    for (const [label, folder, gitDir] of [['another repository', other, `${other}/.git`], ['this repository', i.root, `${i.root}/.git`], ['its linked worktree', wt, `${wt}/.git`], ['a bare repository', bare, bare], ['a path that is not there', missing, missing]]) {
      await same('R-3', i, commit(`--git-dir=${gitDir}`), commit(`-C ${folder}`));
      await same('E-5', i, commit(`--git-dir ${gitDir}`), commit(`-C ${folder}`));
      const r = await at(i, commit(`--git-dir=${gitDir}`));
      if (folder === i.root || folder === wt) check(r.code === 2, `E-5: a commit with --git-dir of ${label} is refused`, j(r));
      else check(r.code === 0 && r.lines.some(l => l.includes('not gated')), `E-5: a commit with --git-dir of ${label} is let through with a note`, j(r));
    }
  } finally {
    i.cleanup(); g.cleanup(); o.cleanup();
  }
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: the installed script with the real kg of this source');
  const i = await makeGoodPacketCopy();
  try {
    gitc(i.root, 'push', '-q', '-u', 'origin', i.branch);
    unlinkSync(join(i.dir, 'TODO.md'));
    const hook = install(i.root);
    requireFlow(i.kgDir);
    stageCode(i.root);
    const bin = join(i.home, 'bin');
    mkdirSync(bin, { recursive: true });
    writeExe(join(bin, 'kg'), `#!/bin/sh\nexec "${process.execPath}" --import "${join(ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')}" "${join(ROOT, 'src', 'cli.ts')}" "$@"\n`);
    for (const [line, plain] of [['git --work-tree . commit -m x', 'git commit -m x'], ['gh api -X POST repos/{owner}/{repo}/pulls -f title=x', "gh api 'repos/{owner}/{repo}/pulls' -f title=x"]]) {
      const want = await hookDecision({ command: plain, cwd: i.root, sessionId: 'S1' }, { userFile: join(i.home, '.knowledge-graph', 'knowledge.json'), env: {} });
      const r = spawnSync('bash', [hook], { cwd: i.root, input: hookInput(line, i.root), encoding: 'utf-8', env: { ...process.env, HOME: i.home, PATH: `${bin}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: i.root } });
      check(want.code === 2 && r.status === 2 && want.lines.every(l => r.stderr.split('\n').includes(l)), `E-12: ${j(line)} exits 2 with the lines of the plain command`, `${r.status} ${r.stderr.slice(0, 400)} want ${j(want)}`);
    }
  } finally {
    i.cleanup();
  }
}

for (const [id, part] of [['R-1', partA], ['R-4', partB], ['R-4', innerProcess], ['R-6', partC], ['R-7', partD], ['E-12', partE]] as const) {
  try { await part(); } catch (e) { check(false, `${id}: the part ran`, (e as Error).stack ?? String(e)); }
}
console.error(failed ? `\n${failed} failed, ${passed} passed` : `\nall ${passed} passed`);
process.exit(failed ? 1 : 0);
