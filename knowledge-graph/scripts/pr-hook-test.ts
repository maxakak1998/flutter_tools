#!/usr/bin/env npx tsx
/**
 * The PR gate hook (spec 9.4, tests 14.5 row b).
 *   Part A (task B1): command recognition, pure.
 *   Part B (task B2): the installed shell script, the installer, the remover, kg doctor (needs bash, jq; doctor needs `npm run build`).
 *   Part C (task B7): the hook's decision on real packets (scratch repos), in-process and through `kg pr gate --hook`.
 *   Part E (Epic knowle-zs1ifqo, R-6): a pull request whose only change is KG data is not blocked by S0, as its commit is not.
 */
import { analyzeCommand, isDraftTitle, answerAddressRefusal, type HookAction } from '../src/pr/hook-commands.js';
import { splitSegments } from '../src/pr/gate-hook.js';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync, realpathSync, unlinkSync, readdirSync, symlinkSync } from 'fs';
import { spawnSync } from 'child_process';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { cpSync } from 'fs';
import { makeGoodPacketCopy, withRefs, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { hookDecision, packetHash, runGate } from '../src/pr/gate.js';
import { readBead } from '../src/pr/bead.js';
import { syncEvidence } from '../src/pr/evidence.js';
import { openPacket } from '../src/pr/packet-store.js';
import { runLint } from '../src/pr/lint.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { shippedTemplatesDir, loadTemplateSet } from '../src/pr/templates.js';
import { renderSkeleton } from '../src/pr/render.js';
import { writeExe } from './fixtures/exe.js';
import { hasRule } from './fixtures/rule-id.js';
import { contentVersion } from '../src/artifacts.js';
const ROOT = new URL('..', import.meta.url).pathname;

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const one = (cmd: string): HookAction | undefined => analyzeCommand(cmd).actions[0];
const show = (cmd: string) => JSON.stringify(analyzeCommand(cmd));

function partA(): void {
  console.error('\n📋 Part A: command recognition (task B1)');
  const segs = splitSegments('git commit -m "fix: mention gh pr ready; and more" && gh pr create --fill');
  assert(segs.length === 2 && segs[1].words.join(' ') === 'gh pr create --fill', 'split at && outside quotes; a quoted ; is text', JSON.stringify(segs));
  assert(analyzeCommand('git commit -m "... gh pr ready ..."').actions.every(x => x.kind === 'commit'), 'a commit message that mentions gh pr ready is not a ready command');
  assert(analyzeCommand("echo 'a; gh pr ready' | cat").actions.length === 0, 'single quotes hide a ;');
  const hd = "git commit -F - <<'EOF'\nsubject\n\ngh pr ready\nEOF\ngh pr create";
  const heredoc = analyzeCommand(hd);
  assert(heredoc.actions.length === 2 && heredoc.actions[0].kind === 'commit' && heredoc.actions[1].kind === 'open', 'a heredoc body is skipped; the commit and the command after it count', show(hd));
  const cm = (c: string) => one(c)?.commit;
  assert(one('cd a && git -C b commit -m x')?.dir === 'a/b' && one('cd a && git -C /abs commit -m x')?.dir === '/abs' && one('cd a && git -C b push')?.dir === 'a/b', 'U5c: git -C y after cd x is x/y (commit and push)');
  assert(analyzeCommand('git commit --dry-run -m x').actions.length === 0, 'U5c: --dry-run records nothing and is not judged');
  assert(cm('git commit --pathspec-from-file=f -m x')?.all === true && cm('git commit --pathspec-from-file f -m x')?.paths.length === 0, 'U5c: --pathspec-from-file is judged like -a');
  const af = cm('git add -A && git commit -m x'); const ad = cm('git add a b && git commit -m x');
  assert(af?.after === true && af.addSpecs === null && ad?.after === true && ad.addSpecs?.join() === 'a,b' && cm('git commit -m x')?.after === false && cm('git add a && git rm b && git commit -m x')?.addSpecs === null, 'U5c H2: an earlier add/rm on the line is seen, with its pathspecs when they are all named');
  assert(cm('git commit -am x')?.all === true && cm('git commit --amend')?.amend === true && cm('git commit -m x -- a b')?.paths.join() === 'a,b' && cm('git commit -m x a b')?.paths.join() === 'a,b', 'U5c: commit flags -a, --amend and pathspecs are read');
  assert(cm('git commit -m msg')?.paths.length === 0 && cm('git commit -F f -C HEAD')?.paths.length === 0 && cm('git commit -sm "a b"')?.paths.length === 0 && cm('git commit --author="A <a@b>" -m x')?.paths.length === 0, 'U5c: the value of a flag is not a pathspec');
  assert(one('git -C sub commit -m x')?.dir === 'sub' && one('git -c k=v commit -m x')?.kind === 'commit' && one('git commit-tree abc') === undefined, 'U5c: git -C sets the folder, -c is skipped, commit-tree is not a commit');
  assert(analyzeCommand('git status').actions.length === 0 && analyzeCommand('ls -la; echo hi').actions.length === 0, 'no trigger: no action');
  const red = one('git push origin feat/x 2>&1 | tail -1');
  assert(red?.kind === 'push' && red.refspecs.length === 1 && red.refspecs[0].src === 'feat/x' && red.refspecs[0].dst === 'feat/x', 'a redirection is not a refspec', show('git push origin feat/x 2>&1 | tail -1'));

  // Epic knowle-18kyfji R-4, R-14: merges and title edits are judged; cancelling auto-merge and a draft title are not
  const mg = (c: string) => analyzeCommand(c).actions[0];
  assert(mg('gh pr merge 36')?.kind === 'merge' && mg('gh pr merge 36')?.changeRef === '36' && mg('gh pr merge 36 --auto --squash')?.changeRef === '36', 'R-4: gh pr merge N (with or without --auto) is a merge of change N', show('gh pr merge 36 --auto'));
  assert(mg('gh pr merge https://github.com/o/r/pull/36/files')?.changeRef === 'https://github.com/o/r/pull/36/files' && mg('gh pr merge fix/x')?.branch === 'fix/x' && mg('gh pr merge')?.branch === null && mg('gh pr merge')?.changeRef === null, 'R-4: gh pr merge takes an address, a branch or nothing');
  assert(mg('gh pr merge 36 --disable-auto') === undefined && mg('gh pr merge --disable-auto') === undefined, 'R-4: gh pr merge --disable-auto only cancels a merge: not judged');
  assert(mg('gh pr merge 36 -R o/r')?.repo === 'o/r' && mg('gh pr merge 36 --body "x y"')?.changeRef === '36', 'R-4: --repo is read and a flag value is not a number');
  assert(mg('glab mr merge 36')?.kind === 'merge' && mg('glab mr merge 36')?.changeRef === '36' && mg('glab mr merge !36 -m "msg"')?.changeRef === '36' && mg('glab mr merge fix/x')?.branch === 'fix/x', 'R-4: glab mr merge N, !N and a branch');
  for (const t of ['Fix x', 'Drafty', 'x Draft: y']) assert(mg(`glab mr update 36 --title "${t}"`)?.kind === 'ready' && mg(`glab mr update 36 --title "${t}"`)?.changeRef === '36', `R-14: a new title "${t}" without a draft prefix marks ready`);
  for (const t of ['Draft: x', '[Draft] x', '(Draft) x', 'WIP: x', 'wip: x', 'DRAFT: x', '[draft] x']) assert(mg(`glab mr update 36 --title "${t}"`) === undefined, `R-14: a title starting "${t.slice(0, 8)}" is a draft: not judged`);
  assert(mg('glab mr update 36 --draft')?.kind === 'mark-draft' && mg('glab mr update 36 --description-file f') === undefined && mg('glab mr update 36 --title x --draft')?.kind === 'mark-draft', 'R-14: --draft puts it back to draft (mark-draft, never ready); a description edit is not judged');
  assert(mg('glab mr update 36 --ready')?.kind === 'ready' && mg('glab mr update 36 --ready --title "Draft: x"')?.kind === 'ready', 'R-14: --ready wins over a draft title in the same command');
  // [PB-1] shell comments: an unquoted word starting with # ends the line's text; quoted or inside a word it stays
  assert(mg('gh pr ready #36')?.changeRef === null && mg('gh pr ready #36')?.branch === null, 'PB-1: gh pr ready #36 runs with no argument (the shell reads #36 as a comment)', show('gh pr ready #36'));
  assert(mg('gh pr merge #36 --auto')?.changeRef === null && mg('glab mr merge #36')?.changeRef === null, 'PB-1: gh pr merge #36 and glab mr merge #36 too');
  assert(mg("gh pr ready '#36'")?.changeRef === '36' && mg('gh pr ready "#36"')?.changeRef === '36' && mg('gh pr ready \\#36')?.changeRef === '36', 'PB-1: a quoted or escaped #36 stays an argument');
  assert(splitSegments('echo a#b').flatMap(s => s.words).join() === 'echo,a#b' && splitSegments('git commit -m x # why').flatMap(s => s.words).join() === 'git,commit,-m,x', 'PB-1: # inside a word stays, a # word ends the line');
  assert(analyzeCommand('git commit -m x # gh pr ready 36').actions.every(x => x.kind === 'commit') && analyzeCommand('git commit -m x # gh pr ready 36').actions.length === 1, 'PB-1: a comment never holds a command');
  assert(analyzeCommand('gh pr ready 36 # now\ngh pr merge 36').actions.map(x => x.kind).join() === 'ready,merge' && analyzeCommand('git push # c\ngit commit -m x').actions.map(x => x.kind).join() === 'push,commit', 'PB-1: the next line after a comment still counts');
  // [PB-3] flags before the subcommand, aliases, bool flags with a value, flag tables checked against the real --help
  const g2 = (c: string) => analyzeCommand(c).actions[0];
  assert(g2('gh pr -R o/r merge 36')?.kind === 'merge' && g2('gh pr -R o/r merge 36')?.repo === 'o/r' && g2('gh pr -R o/r merge 36')?.changeRef === '36', 'PB-3: gh pr -R o/r merge 36 is a merge of 36 in o/r');
  assert(g2('gh -R o/r pr ready 36')?.kind === 'ready' && g2('gh -R o/r pr ready 36')?.repo === 'o/r' && g2('glab -R o/r mr merge 36')?.repo === 'o/r', 'PB-3: a flag before the group word is read too');
  assert(g2('gh -R o/r pr create')?.kind === 'open' && g2('gh --hostname h pr ready 5')?.changeRef === '5', 'PB-3: also for create and --hostname');
  assert(g2('glab mr accept 36')?.kind === 'merge' && g2('glab mr accept 36')?.changeRef === '36' && g2('glab mr accept')?.changeRef === null, 'PB-3: glab mr accept is merge');
  assert(g2('glab mr merge -s 36')?.changeRef === '36' && g2('glab mr merge 36 --squash')?.changeRef === '36' && g2('glab mr merge fix/x --sha abc -m "a b"')?.branch === 'fix/x' && g2('glab mr merge --squash-message "x y" 36')?.changeRef === '36', 'PB-3: glab -s is --squash (no value); --sha, -m and --squash-message take one');
  assert(g2('gh pr merge 36 --disable-auto=false')?.kind === 'merge' && g2('gh pr merge 36 --disable-auto=true') === undefined && g2('gh pr ready 36 --undo=false')?.kind === 'ready' && g2('gh pr ready 36 --undo=true')?.kind === 'mark-draft', 'PB-3: --disable-auto=false and --undo=false cancel nothing');
  assert(g2('glab mr update 36 --wip --title x') === undefined && g2('glab mr update 36 --title x --description-file d')?.kind === 'ready', 'PB-3: glab mr update --wip is a draft; a value flag is not a number');
  for (const c of ['gh pr ready --help', 'gh pr merge -h', 'glab mr merge --help', 'glab mr accept -h', 'glab mr update --help --ready']) assert(g2(c) === undefined, `PB-3: ${c} only prints usage: not judged`);
  assert(g2('gh pr ready -R=o/r 36')?.repo === 'o/r' && g2('gh pr ready -Ro/r 36')?.repo === 'o/r' && g2('gh pr ready --repo=o/r 36')?.repo === 'o/r' && g2('glab mr merge 36 -R=g/s/p')?.repo === 'g/s/p', 'PB-4: -R=o/r, -Ro/r and --repo=o/r all give o/r');
  assert(g2('gh pr ready 36 -d') !== undefined && g2('gh api repos/o/r/pulls/36 -X PATCH')?.kind !== 'ready', 'PB-3: the gh api path still reads after the words move');
  const chain = analyzeCommand('git -C w commit -am x && gh pr ready 36 && gh pr merge 36');
  assert(chain.actions.map(x => x.kind).join() === 'commit,ready,merge', 'E-12: every judged command of a chained line is an action', show('chain'));
  assert(mg("gh api repos/o/r/pulls/36 -X PATCH -f draft=false") === undefined || mg("gh api repos/o/r/pulls/36 -X PATCH -f draft=false")?.kind !== 'ready', 'E-14: raw gh api ready calls stay a known limit (not classified as ready)');

  let a = one('glab mr create --fill');
  assert(a?.kind === 'open' && a.tool === 'glab mr create' && !a.draft && a.pushes, 'glab mr create --fill opens and pushes');
  assert(one('glab mr create -f')?.pushes === true && one('glab mr create --push --title x')?.pushes === true, '-f and --push push too');
  assert(one('glab mr create --title x')?.pushes === false, 'without --push / --fill / -f it does not push');
  assert(one('glab mr create --draft')?.draft === true && one('glab mr create --wip')?.draft === true, '--draft and --wip are drafts');
  assert(one('glab mr create -t "Draft: x"')?.draft === true && one('glab mr create --title=WIP:x')?.draft === true && one('glab mr create -t "(Draft) y"')?.draft === true, 'a draft title prefix makes a draft');
  assert(one('glab mr create -t "Fix the draft"')?.draft === false, 'a title that only contains the word is not a draft');
  assert(one('glab mr create -s feat/y --fill')?.branch === 'feat/y' && one('glab mr create --source-branch=feat/z')?.branch === 'feat/z', '-s / --source-branch name the branch');
  assert(one('glab mr create -R acme/other')?.repo === 'acme/other', '-R names the repository');

  // knowle-jt539zw R-6: a help call is not an open; the same commands without the flag still are; a flag value is not a help call
  assert(one('gh pr create --help') === undefined && one('gh pr create -h') === undefined && one('glab mr create --help') === undefined && one('gh pr new --help') === undefined, 'R-6: --help and -h on gh pr create / new and glab mr create are not an open');
  assert(one('gh pr create')?.kind === 'open' && one('glab mr create')?.kind === 'open' && one('gh pr create --title x --help') === undefined, 'R-6: without the flag they still open; a real --help after other flags is still help');
  assert(one('gh pr create --title --help')?.kind === 'open' && one('glab mr create -t --help')?.kind === 'open' && one('gh pr create --title=--help')?.kind === 'open', 'R-6/E-7: --help as the value of another flag is still judged');
  a = one('gh pr create --title t --body b');
  assert(a?.kind === 'open' && !a.draft && !a.pushes && a.branch === null, 'gh pr create opens');
  assert(one('gh pr new')?.kind === 'open', 'gh pr new opens');
  assert(one('gh pr create -d')?.draft === true && one('gh pr create --draft')?.draft === true, '-d / --draft');
  assert(one('gh pr create -H feat/q')?.branch === 'feat/q' && one('gh pr create --head feat/r')?.branch === 'feat/r', '-H / --head name the branch');
  assert(one('gh pr create --repo acme/other')?.repo === 'acme/other' && one('GH_REPO=acme/x gh pr create')?.repo === 'acme/x', '--repo and a GH_REPO prefix name the repository');

  a = one('git push -o merge_request.create origin feat/x');
  assert(a?.kind === 'open' && a.pushes && a.branch === 'feat/x' && !a.draft, 'git push -o merge_request.create opens');
  assert(one('git push -o merge_request.create -o merge_request.draft')?.draft === true, 'merge_request.draft makes a draft');
  assert(one('git push --push-option=merge_request.create --push-option="merge_request.title=Draft: x"')?.draft === true, 'a draft title push option makes a draft');

  a = one('glab api projects/:id/merge_requests -X POST -f title=x -f source_branch=feat/z');
  assert(a?.kind === 'open' && a.branch === 'feat/z' && !a.draft, 'glab api POST .../merge_requests opens; source_branch names the branch');
  assert(one('glab api projects/:id/merge_requests -f title=x -f draft=true')?.draft === true, 'a field implies POST; draft=true makes a draft');
  assert(analyzeCommand('glab api projects/:id/merge_requests').actions.length === 0, 'a GET is not an open');
  a = one('gh api repos/{owner}/{repo}/pulls -f title=x -f head=feat/q');
  assert(a?.kind === 'open' && a.branch === 'feat/q' && a.repo === null, 'gh api POST .../pulls opens; head names the branch; a placeholder path is this repository');
  const ghOther = one('gh api repos/acme/other/pulls -f title="Draft: x" -f head=h');
  assert(ghOther?.repo === 'acme/other' && ghOther.draft === true, 'gh api names the repository in its path; a draft title');

  a = one('glab mr update --ready');
  assert(a?.kind === 'ready' && a.changeRef === null && !a.draft, 'glab mr update --ready marks ready');
  assert(one('glab mr update 23 -r')?.changeRef === '23', 'glab mr update <id> -r names the change');
  assert(analyzeCommand('glab mr update 23 --description x').actions.length === 0, 'an update that neither says --ready nor drops a draft title is not gated');
  assert(one('gh pr ready')?.kind === 'ready' && one('gh pr ready 12')?.changeRef === '12', 'gh pr ready [number]');
  assert(one('gh pr ready https://github.com/acme/app/pull/12')?.changeRef === 'https://github.com/acme/app/pull/12', 'gh pr ready <url>');
  assert(one('gh pr ready feat/b')?.branch === 'feat/b' && one('gh pr ready feat/b')?.changeRef === null, 'gh pr ready <branch>');
  assert(analyzeCommand('gh pr ready --undo').actions.length === 1 && analyzeCommand('gh pr ready --undo').actions[0].kind === 'mark-draft', 'gh pr ready --undo converts to draft: a mark-draft action, never a ready one');

  a = one('git push');
  assert(a?.kind === 'push' && a.refspecs.length === 0 && a.remote === null && a.unjudged === null, 'a bare git push');
  a = one('git push origin other:feat/x');
  assert(a?.refspecs[0]?.src === 'other' && a.refspecs[0].dst === 'feat/x' && a.remote === 'origin', 'src:dst refspec');
  assert(one('git push -u origin +HEAD:feat/x')?.refspecs[0]?.src === 'HEAD', 'a forced refspec');
  assert(!!one('git push --all')?.unjudged && !!one('git push --mirror')?.unjudged && !!one('git push origin --tags')?.unjudged, '--all / --mirror / --tags are not judged');
  assert(!!one('git push origin :feat/x')?.unjudged && !!one('git push origin --delete feat/x')?.unjudged, 'a delete refspec is not judged');
  assert(analyzeCommand('git push --dry-run').actions.length === 0, 'a dry run pushes nothing');

  assert(one('cd ../other && gh pr create')?.dir === '../other', 'cd before the command is followed');
  assert(one('git -C ../x push')?.dir === '../x' && one('git -C ../x push')?.kind === 'push', 'git -C is followed');
  const two = analyzeCommand('git push && gh pr create');
  assert(two.actions.length === 2 && two.actions[0].index < two.actions[1].index, 'actions keep their order in the line');

  assert(analyzeCommand('KG_PR_GATE_SKIP="hook misread" gh pr create').skipReason === 'hook misread', 'KG_PR_GATE_SKIP="<reason>" is the bypass');
  assert(analyzeCommand('KG_PR_GATE_SKIP= gh pr create').skipReason === null, 'an empty reason is no bypass');
  for (const [c, kind] of [['if true; then gh pr create; fi', 'open'], ['for b in a; do gh pr ready; done', 'ready'], ['if false; then :; else gh pr create; fi', 'open'], ['{ gh pr create; }', 'open'], ['(gh pr create)', 'open'], ['! gh pr create', 'open'], ['sudo gh pr create', 'open'],
    ['bash -c "gh pr create --fill"', 'open'], ["sh -c 'git push origin feat/x'", 'push'], ['git -c user.name=x push origin feat/x', 'push']] as const)
    assert(one(c)?.kind === kind, `MED-4: ${c} is recognised`, show(c));
  assert(one("bash -c 'KG_PR_GATE_SKIP=why gh pr create'") !== undefined && analyzeCommand("bash -c 'KG_PR_GATE_SKIP=why gh pr create'").skipReason === 'why', 'MED-4: a bypass inside bash -c counts');
  assert(one('gh pr create --draft=true')?.draft === true && one('glab mr create --draft=true')?.draft === true && one('gh pr create --draft=false')?.draft === false, 'MED-4: --draft=true is a draft, --draft=false is not');
  assert(isDraftTitle('[Draft] x') && isDraftTitle('wip: lower case') && !isDraftTitle('Drafted'), 'draft prefixes, case-insensitive, prefix only');
}

partA();
/** A temp project with config.json and the hooks installed by setup-hooks.sh. */
function installProject(): string {
  const proj = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-hook-')));
  mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: 'pr-hook-test', project_name: 'pr-hook-test' }) + '\n');
  const r = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
  if (r.status !== 0) throw new Error(`setup-hooks.sh failed: ${(r.stderr || r.stdout).slice(-400)}`);
  return proj;
}

const bashJson = (command: string, cwd: string) => JSON.stringify({ session_id: 'H1', hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, tool_input: { command, description: 'x' } });

function partB(): void {
  console.error('\n📋 Part B: the installed script, installer, remover, doctor (task B2)');
  if (spawnSync('jq', ['--version']).status !== 0) { assert(false, 'jq is installed (required by setup-hooks.sh)'); return; }
  const proj = installProject();
  const bin = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-hook-bin-')));
  const log = join(bin, 'calls.log');
  // a fake kg: records its arguments and stdin, exits with $FAKE_KG_EXIT
  writeExe(join(bin, 'kg'), `#!/bin/bash\n{ echo "ARGS: $*"; echo "STDIN: $(cat)"; } >> "${log}"\necho "fake kg says no" >&2\n[ "\${FAKE_KG_EXIT:-0}" = 2 ] && [ -z "\${FAKE_KG_NOMARK:-}" ] && echo "kg-pr-gate: blocked" >&2\nexit "\${FAKE_KG_EXIT:-0}"\n`);
  rmSync(log, { force: true }); // the warm-up run of writeExe logged its call
  const hook = join(proj, '.claude', 'hooks', 'kg-pr-gate.sh');
  const run = (command: string, fakeExit: number, path = `${bin}:${process.env.PATH}`, extra: Record<string, string> = {}) => spawnSync('bash', [hook], {
    cwd: proj, input: bashJson(command, proj), encoding: 'utf-8',
    env: { ...process.env, PATH: path, FAKE_KG_EXIT: String(fakeExit), CLAUDE_PROJECT_DIR: proj, ...extra },
  });
  try {
    assert(existsSync(hook), 'setup-hooks.sh writes .claude/hooks/kg-pr-gate.sh');
    let r = run('git status', 2);
    assert(r.status === 0 && !existsSync(log), 'no trigger word: exit 0 and kg was not started', r.stderr);
    r = run('gh pr create --fill', 2);
    const calls = existsSync(log) ? readFileSync(log, 'utf-8') : '';
    assert(r.status === 2 && calls.includes('ARGS: pr gate --hook') && calls.includes('"command":"gh pr create --fill"'), 'a trigger: the JSON is piped to kg pr gate --hook, and its exit 2 blocks', calls + r.stderr);
    assert(r.stderr.includes('fake kg says no'), "the gate's lines reach stderr (Claude Code shows them to the agent)");
    assert(run('glab mr create --fill', 0).status === 0, 'kg says pass: exit 0');
    r = run('gh pr create --fill', 2, undefined, { FAKE_KG_NOMARK: '1' });
    assert(r.status === 0 && r.stderr.includes('fake kg says no'), 'LOW-5: exit 2 without the block marker (an older kg) never blocks, and its output still reaches stderr', `${r.status} ${r.stderr}`);
    assert(run('git -c user.name=x push', 2).status === 2, 'MED-4: git -c k=v push triggers the shell prefilter');
    assert(run('git push', 4).status === 0, 'a kg crash (any code but 2) never blocks');
    unlinkSync(log);
    assert(run('git -C sub push', 2).status === 2 && existsSync(log), 'git -C <dir> push triggers too');
    unlinkSync(log);
    assert(run(`curl -X POST http://127.0.0.1:4321/api/answer -d '{}'`, 2).status === 2 && existsSync(log), 'board-approvals-ui E-8: a command naming /api/answer starts kg through the prefilter, and its exit 2 blocks');
    unlinkSync(log);
    assert(run('git commit -m x', 2).status === 2 && existsSync(log), 'U5c H1: a plain git commit starts kg, and its exit 2 blocks');
    assert(run('git add -A && git commit -m x', 0).status === 0, 'U5c H1: kg says pass for a commit: exit 0');
    unlinkSync(log);
    assert(run('git log --oneline', 2).status === 0 && !existsSync(log), 'U5c H1: git log does not start kg');
    // [PB-2] one list of commands: every form the parser classifies reaches kg through the generated prefilter
    const FORMS = [
      'gh pr create', 'gh pr new', 'gh pr create --draft', 'gh pr -R o/r create', 'gh -R o/r pr create', 'glab mr create --fill', 'glab -R o/r mr create',
      'gh pr ready', 'gh pr ready 36', 'gh pr ready #36', "gh pr ready '#36'", 'gh pr ready https://github.com/o/r/pull/36', 'gh pr -R o/r ready 36', 'gh -R o/r pr ready 36', 'gh pr ready 36 -R=o/r', 'gh pr ready --undo=false',
      'glab mr update 36 --ready', 'glab mr update 36 -r', 'glab mr update 36 --title "Fix x"', 'glab -R o/r mr update 36 --ready',
      'gh pr merge', 'gh pr merge 36', 'gh pr merge 36 --auto', 'gh pr merge 36 --squash --delete-branch', 'gh pr merge fix/x', 'gh pr -R o/r merge 36', 'gh -R o/r pr merge 36', 'gh pr merge https://github.com/o/r/pull/36', 'gh pr merge 36 --disable-auto=false',
      'glab mr merge', 'glab mr merge 36', 'glab mr merge 36 -s', 'glab mr accept 36', 'glab mr accept', 'glab -R o/r mr merge 36', 'glab mr merge fix/x --sha abc123',
      'glab api projects/1/merge_requests -X POST -f source_branch=x', 'gh api repos/o/r/pulls -f head=x', 'git push', 'git push origin feat/x', 'git -C sub push', 'git -c k=v push',
      'git commit -m x', 'git add -A && git commit -m x', 'git -C sub commit -m x', 'cd sub && git commit -am x', 'git push -o merge_request.create',
    ];
    const missed = FORMS.filter(c => analyzeCommand(c).actions.length === 0 && !/#36|--undo=false|--disable-auto=false/.test(c));
    assert(missed.length === 0, 'PB-2: the corpus holds only forms the parser classifies', missed.join(' | '));
    const kinds = new Set(FORMS.flatMap(c => analyzeCommand(c).actions.map(x => x.kind)));
    assert(['open', 'ready', 'merge', 'push', 'commit'].every(k => kinds.has(k as never)), 'PB-2: the corpus covers every action kind', [...kinds].join());
    const notStarted: string[] = [];
    for (const c of FORMS) {
      if (existsSync(log)) unlinkSync(log);
      run(c, 0);
      if (!existsSync(log)) notStarted.push(c);
    }
    assert(notStarted.length === 0, 'PB-2: every form the parser classifies starts kg through the generated prefilter (one list of commands)', notStarted.join(' | '));
    for (const c of ['gh pr view 36', 'git status', 'ls -la']) { if (existsSync(log)) unlinkSync(log); run(c, 0); }
    if (existsSync(log)) unlinkSync(log);
    for (const c of ['git status', 'git diff', 'ls -la', 'npm test']) run(c, 0);
    assert(!existsSync(log), 'PB-2: commands outside the families still never start kg', existsSync(log) ? readFileSync(log, 'utf-8') : '');
    r = run('gh pr ready', 2, '/usr/bin:/bin');
    assert(r.status === 0 && r.stderr.includes('kg-pr-gate: not gated: kg is not on PATH'), 'no kg on PATH: exit 0 with one line');

    answerAndMark(proj, hook);

    spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
    const settings = JSON.parse(readFileSync(join(proj, '.claude', 'settings.local.json'), 'utf-8'));
    const regs = (settings.hooks?.PreToolUse ?? []).filter((e: any) => e.matcher === 'Bash').flatMap((e: any) => e.hooks).filter((h: any) => String(h.command).endsWith('.claude/hooks/kg-pr-gate.sh'));
    assert(regs.length === 1, 'the installer run twice registers the hook once', JSON.stringify(regs));

    const cliJs = join(ROOT, 'dist', 'cli.js');
    if (!existsSync(cliJs)) assert(false, 'dist/cli.js exists (run npm run build)');
    else {
      const doctor = () => (spawnSync(process.execPath, [cliJs, 'doctor'], { cwd: proj, encoding: 'utf-8',
        env: { ...process.env, CLAUDE_PROJECT_DIR: proj, OLLAMA_URL: 'http://127.0.0.1:9', KG_SESSIONS_DIR: join(proj, '.sessions') } }).stdout ?? '').replace(/\x1b\[[0-9;]*m/g, '');
      let out = doctor();
      const gate = out.match(/Gate hooks: (\d+)\/(\d+) registered/);
      assert(!!gate && gate[1] === gate[2], 'doctor: every gate hook registered, the PR gate included', out.split('\n').filter(l => l.includes('Gate hooks')).join(' '));
      unlinkSync(hook);
      out = doctor();
      assert(/Hooks: .*missing: .*kg-pr-gate\.sh/.test(out), 'doctor names a missing kg-pr-gate.sh', out.split('\n').filter(l => l.includes('Hooks')).join(' '));
      spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
    }

    const rm = spawnSync('bash', [join(ROOT, 'scripts', 'remove-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
    const after = JSON.parse(readFileSync(join(proj, '.claude', 'settings.local.json'), 'utf-8'));
    const left = JSON.stringify(after.hooks?.PreToolUse ?? []).includes('kg-pr-gate.sh');
    assert(rm.status === 0 && !existsSync(hook) && !left, 'remove-hooks.sh removes the script and its registration', rm.stderr);
  } finally {
    rmSync(proj, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
}

/**
 * hook-dead-chain R-13, R-14 (E-15, E-16): a passing check's lines reach the model as additionalContext, a refusal is unchanged,
 * and the script itself leaves the shell start mark before it looks for a trigger word.
 */
function answerAndMark(proj: string, hook: string): void {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-hook-say-')));
  const say = join(dir, 'say');
  const log = join(dir, 'calls.log');
  writeExe(join(dir, 'kg'), `#!/bin/bash\ncat >/dev/null\necho "$*" >> "${log}"\ncat "${say}" >&2\nexit "\${FAKE_KG_EXIT:-0}"\n`);
  // a PATH with what the script itself calls and nothing else: no jq, no node
  const bare = join(dir, 'bare');
  mkdirSync(bare);
  for (const t of ['bash', 'cat', 'head', 'grep', 'mkdir', 'id']) symlinkSync(spawnSync('sh', ['-c', `command -v ${t}`], { encoding: 'utf-8' }).stdout.trim(), join(bare, t));
  const marks = join(dir, `claude-kg-hooks-${process.getuid!()}`);
  const hookRun = (command: string, text: string, exit = 0, path = `${dir}:${process.env.PATH}`, ids: Record<string, string> = {}) => {
    writeFileSync(say, text);
    return spawnSync('/bin/bash', [hook], { cwd: proj, encoding: 'utf-8', input: JSON.stringify({ session_id: 'H2', tool_use_id: 'toolu_1', ...ids, cwd: proj, tool_input: { command } }), env: { ...process.env, PATH: path, TMPDIR: dir, FAKE_KG_EXIT: String(exit), CLAUDE_PROJECT_DIR: proj } });
  };
  const answer = (stdout: string): { hookEventName?: string; additionalContext?: string; permissionDecision?: string } | null => { try { return JSON.parse(stdout).hookSpecificOutput; } catch { return null; } };
  try {
    console.error('\n📋 R-14: the answer of the change check');
    const text = 'kg-pr-gate: say "x" \\ and \\n\tafter a tab\r\nsecond line: $HOME `id` %s & * ü — end';
    for (const [label, path] of [['with jq', `${dir}:${process.env.PATH}`], ['without jq and node', `${dir}:${bare}`]]) {
      const r = hookRun('git push', `${text}\n`, 0, path);
      const a = answer(r.stdout);
      assert(r.status === 0 && a?.hookEventName === 'PreToolUse' && a.additionalContext === text && a.permissionDecision === undefined && r.stderr === '', `EV-8 (${label}): a passing check with a message: exit 0, that message as additionalContext, nothing on stderr, no permission decision`, `${r.status} out=${r.stdout} err=${r.stderr}`);
    }
    let r = hookRun('git push', 'a\u0001b\u001bc\n', 0, `${dir}:${bare}`);
    assert(answer(r.stdout)?.additionalContext === 'a b c', 'other control characters become a space: the JSON stays valid', r.stdout);
    r = hookRun('git push', '');
    assert(r.status === 0 && r.stdout === '' && r.stderr === '', 'a passing check with no message: no output at all', r.stdout + r.stderr);
    r = hookRun('git push', 'S2 nope | fix: it\nkg-pr-gate: blocked\n', 2);
    assert(r.status === 2 && r.stdout === '' && r.stderr === 'S2 nope | fix: it\nkg-pr-gate: blocked\n', 'EV-8: a refusal: exit 2, the same stderr, stdout empty', `${r.status} out=${r.stdout} err=${r.stderr}`);
    r = hookRun('git push', 'unknown command\n', 2);
    assert(r.status === 0 && r.stdout === '' && r.stderr === 'unknown command\n', 'E-16: an older kg (exit 2, no marker) refuses nothing and hands the model nothing', `${r.status} out=${r.stdout} err=${r.stderr}`);
    r = hookRun('git push', '', 0, bare);
    assert(r.status === 0 && r.stdout === '' && r.stderr === 'kg-pr-gate: not gated: kg is not on PATH\n', 'EV-8: a missing kg leaves its line on stderr, stdout empty', `${r.status} out=${r.stdout} err=${r.stderr}`);

    console.error('\n📋 R-13: the start mark of every shell command');
    const marked = (tid: string) => existsSync(join(marks, `kg-shell-start-H2-${tid}`));
    rmSync(log, { force: true });
    r = hookRun('ls -la', '', 0, undefined, { tool_use_id: 'toolu_plain' });
    assert(r.status === 0 && marked('toolu_plain') && !existsSync(log) && r.stdout === '' && r.stderr === '', 'E-15: a command without a trigger word leaves the mark and does not start kg', `${r.stdout}${r.stderr}`);
    hookRun('git push', 'kg-pr-gate: blocked\n', 2, undefined, { tool_use_id: 'toolu_refused' });
    assert(marked('toolu_refused'), 'a refused command leaves its mark too');
    hookRun('git push', '', 0, `${bare}:${dirname(spawnSync('sh', ['-c', 'command -v jq'], { encoding: 'utf-8' }).stdout.trim())}:/nonexistent`, { tool_use_id: 'toolu_nokg' });
    assert(marked('toolu_nokg'), 'with kg missing the mark is still written');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

partB();

/** Board approvals (board-approvals-ui, BR-13, E-8): an agent never posts an answer to the board's answer address. */
async function partAnswerAddress(): Promise<void> {
  console.error('\n📋 answer address (E-8)');
  const LINE = 'answer: only the owner answers an approval, on the board page | fix: tell the person the id; they answer on kg board or in this chat';
  for (const c of [
    `curl -X POST http://127.0.0.1:4321/api/answer -d '{}'`,
    `node -e "fetch('http://127.0.0.1:4321/api/answer')"`,
    `wget --post-data={} http://localhost:1/api/answer`,
    `python3 -c "import requests; requests.post('http://127.0.0.1:1/api/answer')"`,
    `python3 -c "import urllib.request as u; u.urlopen('http://x/api/answer')"`,
    `echo hi && curl -s 127.0.0.1:4321/api/answer`,
    `Invoke-WebRequest -Uri http://127.0.0.1:1/api/answer`,
    `nc 127.0.0.1 4321 <<< 'POST /api/answer HTTP/1.1'`,
  ]) assert(answerAddressRefusal(c) === LINE, `refused: ${c}`, String(answerAddressRefusal(c)));
  for (const c of [`grep -n "/api/answer" src/board/server.ts`, `rg /api/answer docs`, 'git status', `curl http://127.0.0.1:4321/api/board`, `grep -rn "/api/answer" src/board/http-utils.ts`, `sed -n 1,20p src/board/server.ts`]) {
    assert(answerAddressRefusal(c) === null, `passes: ${c}`, String(answerAddressRefusal(c)));
  }
  const dir = mkdtempSync(join(tmpdir(), 'kg-hook-answer-'));
  try {
    const r = await hookDecision({ command: `curl -X POST http://127.0.0.1:4321/api/answer -d '{}'`, cwd: dir, sessionId: '' }, { env: {} });
    assert(r.code === 2 && r.lines.includes(LINE), 'hookDecision blocks it with the line, in any folder', JSON.stringify(r));
    const ok = await hookDecision({ command: `grep -n "/api/answer" src/board/server.ts`, cwd: dir, sessionId: '' }, { env: {} });
    assert(ok.code === 0 && ok.lines.length === 0, 'hookDecision lets a read of the code pass');
    const cli = spawnSync(TSX, [CLI, 'pr', 'gate', '--hook'], { cwd: dir, input: JSON.stringify({ tool_input: { command: `curl http://127.0.0.1:1/api/answer` }, cwd: dir }), encoding: 'utf-8' });
    assert(cli.status === 2 && cli.stderr.includes('kg-pr-gate: blocked') && cli.stderr.includes(LINE), 'kg pr gate --hook exits 2 with the block marker and the line', `${cli.status} ${cli.stderr}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
await partAnswerAddress();
async function partC(): Promise<void> {
  console.error('\n📋 Part C: the decision on real packets (task B7)');
  const decide = (g: GoodPacket, command: string, cwd = g.root) =>
    hookDecision({ command, cwd, sessionId: '' }, { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
  const reprove = async (g: GoodPacket) => { await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); await g.resync(); };
  const short = (h: string) => h.replace(/^sha256:/, '').slice(0, 12);

  const g = await makeGoodPacketCopy();
  try {
    gitc(g.root, 'push', '-q', '-u', 'origin', g.branch);
    let r = await decide(g, 'gh pr create --title x');
    assert(r.code === 0 && r.lines.length === 1 && /^kg-pr-gate: bulk-export is marked ready: its ready record is written for diff [0-9a-f]{12}$/.test(r.lines[0]), 'complete and pushed: gh pr create passes with the marked-ready line only (BR-3)', r.lines.join('\n'));
    assert((await decide(g, 'glab mr create --fill')).code === 0, 'complete: glab mr create --fill passes');
    assert((await decide(g, 'git status')).code === 0 && (await decide(g, 'git commit -m "x gh pr ready y"')).lines.length === 0, 'no judged command: pass, no line');
    assert((await decide(g, 'gh pr create', join(g.root, 'lib'))).code === 0, 'a hook cwd in a subfolder is gated like the root');

    { const pk = readPacket(g.dir); pk.handed_over.ready = { at: '', diff_hash: '', packet_hash: '' }; writePacket(g.dir, pk); } // the mark-ready cases above wrote a ready record: the change is a draft again here: the cases below judge S2, not S3
    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, withRefs('later', g.beadRef)); await reprove(g);
    r = await decide(g, 'gh pr create');
    assert(r.code === 2 && r.lines.some(l => /^S2 branch feat\/bulk-export: HEAD [0-9a-f]{7} is not pushed; the change would show [0-9a-f]{7} \| fix: git push, then run the command again$/.test(l)), 'an unpushed HEAD at gh pr create: S2', r.lines.join('\n'));
    r = await decide(g, 'git push && gh pr create');
    assert(r.code === 0, 'git push earlier in the same line: gated normally (passes)', r.lines.join('\n'));
    gitc(g.root, 'push', '-q');

    const handed = diffHash(g.root, 'origin', 'main').hash;
    const p = readPacket(g.dir);
    p.handed_over = { at: '2026-12-09T05:00:00Z', diff_hash: handed, packet_hash: 'sha256:x', draft: false, ready: { at: '2026-12-09T05:00:00Z', diff_hash: handed, packet_hash: 'sha256:x' } };
    writePacket(g.dir, p);
    assert((await decide(g, 'git push')).code === 0, 'a push with an unchanged diff hash passes');
    gitc(g.root, 'branch', 'other', gitc(g.root, 'rev-parse', 'HEAD'));
    writeFileSync(join(g.root, 'lib', 'more.dart'), 'void more() {}\n'); commitAll(g.root, withRefs('more', g.beadRef));
    r = await decide(g, 'git push');
    const nowHash = diffHash(g.root, 'origin', 'main').hash;
    assert(r.code === 2 && r.lines.some(l => l.startsWith(`S3 push: feat/bulk-export was handed over for diff ${short(handed)}, this push makes it ${short(nowHash)} | fix: kg change evidence run`)), 'a push that changes a change handed over as ready: S3', r.lines.join('\n'));
    assert((await decide(g, 'git push origin other:feat/bulk-export')).code === 0, 'git push origin other:feat hashes other, not HEAD');
    for (const c of ['git push --all', 'git push origin --tags', 'git push origin :feat/bulk-export']) {
      r = await decide(g, c);
      assert(r.code === 0 && r.lines.length === 1 && r.lines[0].includes('not judged'), `${c}: passes with one line`, r.lines.join('\n'));
    }
    const q = readPacket(g.dir); q.handed_over.ready.diff_hash = nowHash; writePacket(g.dir, q);
    assert((await decide(g, 'git push')).code === 0, 'after the export is redone the push passes');
    const d = readPacket(g.dir); d.handed_over = { at: '2026-12-09T06:00:00Z', diff_hash: 'sha256:old', packet_hash: '', draft: true, ready: { at: '', diff_hash: '', packet_hash: '' } }; writePacket(g.dir, d);
    assert((await decide(g, 'git push')).code === 0, 'a branch handed over only as a draft: pushes are free');

    gitc(g.root, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    gitc(g.root, 'config', 'remote.origin.pushurl', g.repo.origin);
    r = await decide(g, 'gh pr create -R acme/other');
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].startsWith('kg-pr-gate: not gated: acme/other'), '--repo naming another repository: open with a note', r.lines.join('\n'));
    unlinkSync(join(g.dir, 'TODO.md'));
    assert((await decide(g, 'gh pr create -R acme/app')).code === 2, '--repo naming this repository: gated');
    r = await decide(g, 'cd ../other && gh pr create');
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].includes('outside this repository'), 'cd out of the repository: open with a note', r.lines.join('\n'));
  } finally { g.cleanup(); }

  const i = await makeGoodPacketCopy();
  try {
    gitc(i.root, 'push', '-q', '-u', 'origin', i.branch);
    unlinkSync(join(i.dir, 'TODO.md'));
    let r = await decide(i, 'glab mr create --fill');
    assert(r.code === 2 && r.lines.some(l => /^P1 slot 3 TODO\.md: missing/.test(l)), 'glab mr create --fill with an incomplete packet: block with the fix lines', r.lines.join('\n'));
    for (const c of ['glab mr create --draft', 'glab mr create -t "Draft: x"', 'gh pr create -d', 'git push -o merge_request.create -o merge_request.draft']) assert((await decide(i, c)).code === 0, `${c}: a draft opens ungated`);
    for (const c of ['gh pr create', 'git push -o merge_request.create', 'glab api projects/:id/merge_requests -X POST -f title=x -f source_branch=feat/bulk-export', 'gh api repos/{owner}/{repo}/pulls -f title=x -f head=feat/bulk-export', 'glab mr update --ready', 'glab mr update -r', 'gh pr ready'])
      assert((await decide(i, c)).code === 2, `${c}: gated (incomplete -> block)`);
    assert((await decide(i, 'gh pr ready --undo')).code === 0, 'gh pr ready --undo: not gated');
    r = await decide(i, 'glab mr update 23 --ready');
    assert(r.code === 2 && r.lines.length === 1 && r.lines[0].includes('kg change export --draft --url <address>') && r.lines[0].startsWith('change !23'), 'a number no packet recorded: blocked with the export line (BR-3)', r.lines.join('\n'));
    const p = readPacket(i.dir); p.change.url = 'https://gitlab.example/acme/app/-/merge_requests/23'; writePacket(i.dir, p);
    assert((await decide(i, 'glab mr update 23 --ready')).code === 2, 'the number recorded for this branch: gated');
    r = await decide(i, 'glab mr update 24 --ready');
    assert(r.code === 2 && r.lines[0].includes('kg change export --draft --url <address>'), 'another number: no packet recorded it, blocked (BR-3)', r.lines.join('\n'));
    r = await decide(i, 'gh pr create -H feat/none');
    assert(r.code === 2 && r.lines.some(l => l.startsWith('S0 packet: branch feat/none has no packet')), 'a named branch without a packet: S0 blocks');

    const other = readPacket(i.dir); const own = other.branch; other.branch = 'feat/elsewhere'; writePacket(i.dir, other);
    r = await decide(i, 'gh pr create -H feat/elsewhere');
    assert(r.code === 2 && !r.lines.some(l => l.includes('is not checked out here')), 'a named branch with a packet that is not the checked-out one is judged, not passed with an info line (decision 90fa6f99 superseded)', r.lines.join('\n'));
    other.branch = own; writePacket(i.dir, other);

    r = await decide(i, 'KG_PR_GATE_SKIP="hook misread" glab mr create --fill');
    const b = readPacket(i.dir).gate_bypass.at(-1);
    const act = readFileSync(join(i.kgDir, 'activity.log'), 'utf-8');
    assert(r.code === 0 && b?.kind === 'hook' && b.reason === 'hook misread' && b.command.includes('glab mr create --fill') && b.diff_hash.startsWith('sha256:'), 'KG_PR_GATE_SKIP lets it through and records the bypass in packet.json', r.lines.join('\n'));
    assert(act.includes('"event":"pr_gate_bypass"') && act.includes('hook misread'), 'and one pr_gate_bypass line in activity.log');

    const cli = (cmd: string) => spawnSync(TSX, [CLI, 'pr', 'gate', '--hook'], { cwd: i.root, env: i.env, encoding: 'utf-8', input: JSON.stringify({ session_id: 'H1', hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: i.root, tool_input: { command: cmd } }) });
    const c1 = cli('gh pr create');
    assert(c1.status === 2 && /P1 slot 3 TODO\.md/.test(c1.stderr) && c1.stderr.includes('kg-pr-gate: blocked'), 'kg pr gate --hook (old name): exit 2, the lines on stderr', c1.stdout + c1.stderr);
    assert(cli('git status').status === 0, 'kg pr gate --hook: no judged command, exit 0');
  } finally { i.cleanup(); }

  const hb = await makeGoodPacketCopy();
  try {
    gitc(hb.root, 'push', '-q', '-u', 'origin', hb.branch);
    const uf = join(hb.home, '.knowledge-graph', 'knowledge.json');
    const hashNow = async () => packetHash(await openPacket({ root: hb.root, sessionId: '', userFile: uf, env: {} }), null);
    const before = await hashNow();
    const heredoc = "KG_PR_GATE_SKIP='hook misread' gh pr create --body-file - <<'EOF'\n## Why\nbecause\nEOF";
    let r = await decide(hb, heredoc);
    await hb.resync();
    const ev = readFileSync(join(hb.dir, 'EVIDENCE.md'), 'utf-8');
    const lint1 = await runLint({ root: hb.root, complete: true, sessionId: '', userFile: uf, env: {} });
    assert(r.code === 0 && !/^## Why/m.test(ev) && !lint1.violations.some(v => v.rule === 'P2'), 'HIGH-1: a heredoc command with a "## Why" body line leaves EVIDENCE.md parseable', ev.split('\n').slice(-8).join('|') + lint1.lines.join('; '));
    const h1 = await hashNow();
    await decide(hb, heredoc); await hb.resync();
    assert(h1 === await hashNow(), 'HIGH-1: the packet hash is unchanged across a re-run of the bypass');
    assert(h1 === before, 'HIGH-1: a bypass line never moves the packet hash');
    r = await decide(hb, 'GITLAB_TOKEN=secret KG_PR_GATE_SKIP=x glab mr create --fill');
    await hb.resync();
    const pj = readFileSync(join(hb.dir, 'packet.json'), 'utf-8');
    const ev2 = readFileSync(join(hb.dir, 'EVIDENCE.md'), 'utf-8');
    const act = readFileSync(join(hb.kgDir, 'activity.log'), 'utf-8');
    assert(!pj.includes('secret') && !ev2.includes('secret') && !act.includes('secret') && pj.includes('KG_PR_GATE_SKIP=x glab mr create --fill'), 'HIGH-1: an env assignment word other than KG_PR_GATE_SKIP never reaches packet.json, EVIDENCE.md or activity.log');
    const long = await decide(hb, `KG_PR_GATE_SKIP=y glab mr create --title ${'a'.repeat(500)}`);
    assert(long.code === 0 && readPacket(hb.dir).gate_bypass.at(-1)!.command.length <= 300, 'HIGH-1: the recorded command is capped at 300 chars');
  } finally { hb.cleanup(); }

  const k = await makeGoodPacketCopy();
  try {
    gitc(k.root, 'push', '-q', '-u', 'origin', k.branch);
    const p = readPacket(k.dir); p.template.roles_hash = 'sha256:' + '0'.repeat(64); writePacket(k.dir, p);
    assert((await decide(k, 'gh pr create')).code === 2, 'K2 (other roles): block');
    writeFileSync(join(k.dir, 'packet.json'), '{ broken');
    assert((await decide(k, 'gh pr create')).code === 2, 'an unparsable packet.json: block');
  } finally { k.cleanup(); }
  const t = await makeGoodPacketCopy();
  try {
    gitc(t.root, 'push', '-q', '-u', 'origin', t.branch);
    cpSync(shippedTemplatesDir(), join(t.kgDir, 'pr-templates'), { recursive: true }); // untracked: K1
    const r = await decide(t, 'gh pr create');
    assert(r.code === 0 && r.lines.length === 1 && hasRule(r.lines[0], 'K1'), "K1 (the team's set is unusable): open with a note", r.lines.join('\n'));
  } finally { t.cleanup(); }

  const n = await makeGoodPacketCopy();
  try {
    let r = await decide(n, 'gh pr create');
    assert(r.code === 2 && r.lines.includes('S2 branch feat/bulk-export: never pushed | fix: push first (git push -u origin feat/bulk-export), then run the command again'), 'a branch never pushed at gh pr create: S2 push first', r.lines.join('\n'));
    for (const c of ['glab mr create --fill', 'glab mr create -f']) { r = await decide(n, c); assert(r.code === 0, `${c} pushes itself: gated normally`, r.lines.join('\n')); }
    assert((await decide(n, 'git push')).code === 0, 'a push of a branch never handed over passes');
    const sp = join(n.kgDir, 'settings.json'); const s = JSON.parse(readFileSync(sp, 'utf-8')); delete s.pr; writeFileSync(sp, JSON.stringify(s));
    r = await decide(n, 'gh pr create');
    assert(r.code === 0 && r.lines.length === 0, 'no pr section: silent pass (spec 4.2)');
  } finally { n.cleanup(); }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: mandatory flow and S6 (U5a)');
  const decide = (g: GoodPacket, command: string) =>
    hookDecision({ command, cwd: g.root, sessionId: '' }, { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
  const require = (g: GoodPacket) => writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
  const dropPr = (g: GoodPacket, how: 'remove' | 'disable') => {
    const sp = join(g.kgDir, 'settings.json'); const s = JSON.parse(readFileSync(sp, 'utf-8'));
    if (how === 'remove') delete s.pr; else s.pr.enabled = false;
    writeFileSync(sp, JSON.stringify(s));
  };
  // commit exactly one file: installed.json (written by require) must not ride along
  const only = (g: GoodPacket, file: string, msg: string) => { gitc(g.root, 'add', file); gitc(g.root, 'commit', '-q', '-m', msg); };
  const sub = (g: GoodPacket, branch: string, from: string, file: string, text: string) => {
    gitc(g.root, 'checkout', '-q', '-b', branch, from);
    mkdirSync(join(g.root, file, '..'), { recursive: true });
    writeFileSync(join(g.root, file), text);
    only(g, file, `change ${file}`);
  };

  const a = await makeGoodPacketCopy();
  try {
    gitc(a.root, 'push', '-q', '-u', 'origin', a.branch);
    dropPr(a, 'remove');
    let r = await decide(a, 'git push');
    assert(r.code === 0 && r.lines.length === 0, 'H1: no pr section and no kg-work record: silent, as before');
    dropPr(a, 'remove'); 
    require(a);
    r = await decide(a, 'gh pr create');
    assert(r.code === 2 && r.lines.length === 1 && r.lines[0] === 'change flow missing: run kg init', 'no pr section + kg-work recorded: blocks with the one line', r.lines.join('\n'));
    r = await decide(a, 'git push');
    assert(r.code === 2 && r.lines[0] === 'change flow missing: run kg init', 'a push is blocked the same way');
    assert((await decide(a, 'git status')).code === 0, 'a command that is not an open, ready or push still passes');
    for (const c of ['git -C ../other push', 'cd /tmp && git push', 'gh pr create --repo other/x', 'gh pr create -d', 'git push -o merge_request.create -o merge_request.draft']) {
      r = await decide(a, c);
      assert(r.code === 0 && !r.lines.includes('change flow missing: run kg init'), `M2: ${c} stays open when the flow is missing`, r.lines.join('\n'));
    }
  } finally { a.cleanup(); }

  const d = await makeGoodPacketCopy();
  try {
    gitc(d.root, 'push', '-q', '-u', 'origin', d.branch);
    dropPr(d, 'remove');
    const sp = join(d.kgDir, 'settings.json'); const s = JSON.parse(readFileSync(sp, 'utf-8')); s.pr = { enabled: false }; writeFileSync(sp, JSON.stringify(s));
    let r = await decide(d, 'gh pr create');
    assert(r.code === 0 && r.lines.length === 0, 'H1: enabled:false without a kg-work record: silent');
    require(d);
    r = await decide(d, 'gh pr create');
    assert(r.code === 2 && r.lines[0] === 'change flow missing: run kg init', 'enabled:false counts as missing: blocks when flow is required', r.lines.join('\n'));
  } finally { d.cleanup(); }

  const n = await makeGoodPacketCopy();
  try {
    gitc(n.root, 'push', '-q', '-u', 'origin', n.branch);
    const stage = (g: GoodPacket, file: string, text = 'void a() {}\n') => { mkdirSync(join(g.root, file, '..'), { recursive: true }); writeFileSync(join(g.root, file), text); gitc(g.root, 'add', file); };
    const activity = (g: GoodPacket) => { try { return readFileSync(join(g.kgDir, 'activity.log'), 'utf-8'); } catch { return ''; } };
    const NOPKT = 'commit: feat/nopkt has no packet | fix: load the kg-work skill (branch, bead, Epic reviewed by the person, kg change new <slug> --bead <ref>) before committing code';

    // U5c: not required -> silent, whatever is committed
    gitc(n.root, 'checkout', '-q', '-b', 'feat/nopkt', 'main');
    stage(n, 'lib/new.dart');
    let r = await decide(n, 'git commit -m x');
    assert(r.code === 0 && r.lines.length === 0, 'U5c: no kg-work record: a code commit with no packet passes silently', r.lines.join('\n'));
    require(n);
    // required: a code commit with no packet blocks, with the line that names the fix
    r = await decide(n, 'git commit -m x');
    assert(r.code === 2 && r.lines.length === 1 && r.lines[0] === NOPKT, 'U5c: a code commit on a branch with no packet is blocked', r.lines.join('\n'));
    for (const c of ['git -C . commit -m x', 'git -c user.name=x commit -m x', 'FOO=1 git commit -m x', 'cd . && git commit -m x', "git commit -F - <<'EOF'\nsubject\nEOF", 'git commit --amend -m x', 'git commit -m x lib/new.dart', 'git commit -sm x']) {
      r = await decide(n, c);
      assert(r.code === 2 && r.lines[0] === NOPKT, `U5c: recognised and judged: ${c.split('\n')[0]}`, r.lines.join('\n'));
    }
    // another repository / not a git folder: open
    r = await decide(n, 'git -C /tmp commit -m x');
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].includes('runs outside this repository'), 'U5c: git -C <other repo> commit stays open with a note', r.lines.join('\n'));
    r = await decide(n, 'cd /tmp && git commit -m x');
    assert(r.code === 0 && r.lines.every(l => l.startsWith('kg-pr-gate: not gated')), 'U5c: cd to another folder: open', r.lines.join('\n'));
    // KG data only: passes on a feature branch and on the target branch
    gitc(n.root, 'reset', '-q');
    stage(n, '.knowledge-graph/sync/chunks/x.json', '{}\n');
    r = await decide(n, 'git commit -m sync');
    assert(r.code === 0 && r.lines.length === 0, 'U5c: a KG-data-only commit passes on a feature branch', r.lines.join('\n'));
    gitc(n.root, 'reset', '-q'); gitc(n.root, 'checkout', '-q', 'main');
    stage(n, '.knowledge-graph/sync/chunks/y.json', '{}\n');
    r = await decide(n, 'git commit -m sync');
    assert(r.code === 0 && r.lines.length === 0, 'U5c: a KG-data-only commit passes on the target branch', r.lines.join('\n'));
    // U6 MED 7: what kg init installs counts as KG data, so a branch with no packet can still commit it
    gitc(n.root, 'reset', '-q');
    for (const f of ['.claude/rules/knowledge-graph.md', '.claude/skills/kg-work/SKILL.md', '.claude/hooks/kg-other.sh', '.knowledge-graph/notes.txt']) stage(n, f, 'x\n');
    r = await decide(n, 'git commit -m init');
    assert(r.code === 0 && r.lines.length === 0, 'U6: the files kg init installs (artifact targets, kg-* hooks, .knowledge-graph/) commit with no packet', r.lines.join('\n'));
    stage(n, '.claude/skills/own-skill/SKILL.md', 'x\n');
    r = await decide(n, 'git commit -m own');
    assert(r.code === 2 && r.lines[0].startsWith('commit: main is the target branch'), 'U6: a project skill that is not a KG artifact is still code', r.lines.join('\n'));
    gitc(n.root, 'reset', '-q');
    stage(n, 'lib/direct.dart');
    r = await decide(n, 'git commit -m direct');
    assert(r.code === 2 && r.lines[0].startsWith('commit: main is the target branch'), 'U5c: a code commit on the target branch is blocked', r.lines.join('\n'));
    r = await decide(n, 'git commit -m direct lib/direct.dart');
    assert(r.code === 2, 'U5c: a pathspec commit naming a code file is judged by that path', r.lines.join('\n'));
    r = await decide(n, 'git commit -m sync -- .knowledge-graph/sync/chunks/y.json');
    assert(r.code === 0 && r.lines.length === 0, 'U5c: a pathspec commit of a KG-data path only passes although code is staged', r.lines.join('\n'));
    gitc(n.root, 'reset', '-q');
    // -a judges tracked modified files; untracked ones stay out
    writeFileSync(join(n.root, 'lib', 'export.dart'), 'void exportInvoices2() {}\n');
    r = await decide(n, 'git commit -m x');
    assert(r.code === 0 && r.lines.length === 0, 'U5c: nothing staged and no -a: nothing to judge, passes', r.lines.join('\n'));
    for (const c of ['git commit -am x', 'git commit -a -m x', 'git commit --all -m x']) {
      r = await decide(n, c);
      assert(r.code === 2 && r.lines[0].startsWith('commit: main is the target branch'), `U5c: ${c} judges the modified tracked file`, r.lines.join('\n'));
    }
    gitc(n.root, 'checkout', '-q', '--', 'lib/export.dart');
    // --amend judges the paths of HEAD
    gitc(n.root, 'checkout', '-q', 'feat/nopkt');
    gitc(n.root, 'reset', '-q');
    writeFileSync(join(n.root, 'lib', 'new.dart'), 'void a() {}\n'); gitc(n.root, 'add', 'lib/new.dart'); gitc(n.root, 'commit', '-q', '-m', 'code');
    r = await decide(n, 'git commit --amend -m reworded');
    assert(r.code === 2 && r.lines[0] === NOPKT, 'U5c: --amend of a code commit is judged by the paths of HEAD', r.lines.join('\n'));
    // detached HEAD
    gitc(n.root, 'checkout', '-q', '--detach');
    stage(n, 'lib/det.dart');
    r = await decide(n, 'git commit -m x');
    assert(r.code === 2 && r.lines[0].startsWith('commit: HEAD is detached'), 'U5c: a code commit on a detached HEAD is blocked', r.lines.join('\n'));
    gitc(n.root, 'reset', '-q', '--hard'); gitc(n.root, 'checkout', '-q', 'feat/nopkt');
    // bypass: allowed, recorded in the activity log
    stage(n, 'lib/b.dart');
    r = await decide(n, 'KG_PR_GATE_SKIP="rebase fixup" git commit -m x');
    assert(r.code === 0 && r.lines[0].startsWith('kg-pr-gate: bypassed (rebase fixup)') && activity(n).includes('pr_gate_bypass') && activity(n).includes('rebase fixup'), 'U5c: KG_PR_GATE_SKIP lets a commit through and records it', r.lines.join('\n'));
    // git error fails open: a broken index cannot be diffed
    gitc(n.root, 'reset', '-q');
    const idx = join(n.root, '.git', 'index'); const idxBak = readFileSync(idx);
    writeFileSync(idx, 'garbage');
    r = await decide(n, 'git commit -m x');
    writeFileSync(idx, idxBak);
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].startsWith('kg-pr-gate: not gated: commit: git could not list'), 'U5c: a git error fails open with a not gated line', r.lines.join('\n'));

    // a packet of the branch: skeleton output blocks with rule ids, a filled packet passes
    gitc(n.root, 'checkout', '-q', n.branch);
    gitc(n.root, 'reset', '-q', '--hard');
    stage(n, 'lib/feature.dart');
    r = await decide(n, 'git commit -m x');
    assert(r.code === 0 && r.lines.length === 0, 'U5c: a filled packet lets a code commit pass', r.lines.join('\n'));
    const outPath = join(n.dir, 'OUTPUT.md');
    const goodOut = readFileSync(outPath, 'utf-8');
    writeFileSync(outPath, renderSkeleton((loadTemplateSet(shippedTemplatesDir(), 'shipped').set as { roles: Record<string, never> }).roles.OUTPUT, 'Bulk invoice export'));
    r = await decide(n, 'git commit -m x');
    assert(r.code === 2 && /^commit: fill the Epic, output contract and task file first \(([A-Z0-9]+, )*P[23]\b.*\) \| fix: kg change lint$/.test(r.lines[0]), 'U5c: a skeleton output contract blocks with the rule ids', r.lines.join('\n'));
    assert(r.lines.length > 1, 'U5c: the block lists the first problems', r.lines.join('\n'));
    writeFileSync(outPath, goodOut);
    const todoPath = join(n.dir, 'TODO.md');
    const goodTodo = readFileSync(todoPath, 'utf-8');
    rmSync(todoPath);
    r = await decide(n, 'git commit -m x');
    assert(r.code === 2 && r.lines[0].includes('(P1)'), 'U5c: a missing task file is P1', r.lines.join('\n'));
    writeFileSync(todoPath, goodTodo);
    r = await decide(n, 'git commit -m x');
    assert(r.code === 0 && r.lines.length === 0, 'U5c: the packet filled again: passes', r.lines.join('\n'));
    // K2
    const pk = readPacket(n.dir); const hash = pk.template.roles_hash; pk.template.roles_hash = 'sha256:' + '0'.repeat(64); writePacket(n.dir, pk);
    r = await decide(n, 'git commit -m x');
    assert(r.code === 2 && r.lines[0].includes('(K2)'), 'U5c: a packet written against other roles is K2', r.lines.join('\n'));
    pk.template.roles_hash = hash; writePacket(n.dir, pk);
    // knowle-xnzgw4r: the packet exists only as an old tracked folder: it is not restored, the commit is blocked with the no-packet line
    const folder = join(n.kgDir, 'packets', pk.id);
    mkdirSync(folder, { recursive: true });
    for (const f of ['OUTPUT.md', 'TODO.md', 'EVIDENCE.md', 'packet.json']) writeFileSync(join(folder, f), readFileSync(join(n.dir, f)));
    gitc(n.root, 'add', '-f', '.knowledge-graph/packets');
    const moved = join(n.home, 'moved-packet'); rmSync(moved, { recursive: true, force: true });
    cpSync(n.dir, moved, { recursive: true }); rmSync(n.dir, { recursive: true });
    r = await decide(n, 'git commit -m x');
    assert(r.code === 2 && r.lines[0] === NOPKT.replace('feat/nopkt', n.branch) && !existsSync(n.dir), 'knowle-xnzgw4r: an old tracked folder does not stand in for a missing packet (no restore)', r.lines.join('\n'));
    cpSync(moved, n.dir, { recursive: true }); // the later parts need the packet back
    rmSync(moved, { recursive: true, force: true });

    // ---- review fixes (U5c)
    gitc(n.root, 'checkout', '-q', '-f', 'feat/nopkt');
    gitc(n.root, 'reset', '-q', '--hard');
    writeFileSync(join(n.root, 'lib', 'h2.dart'), 'void h() {}\n');
    for (const c of ['git add -A && git commit -m x', "git add -A && git commit -m 'T-1 do it' -m 'Refs: upcozm-x'", 'git add lib/h2.dart && git commit -m x', 'git add . && git commit -m x']) {
      r = await decide(n, c);
      assert(r.code === 2 && r.lines[0] === NOPKT, `U5c H2: ${c} is judged on the tree the add will stage`, r.lines.join('\n'));
    }
    r = await decide(n, 'git add .knowledge-graph/sync && git commit -m x');
    assert(r.code === 0 && r.lines.length === 0, 'U5c H2: an add of KG data only passes although other files are untracked', r.lines.join('\n'));
    // M1: a nested repository
    const nested = join(n.root, 'nested'); mkdirSync(nested, { recursive: true });
    spawnSync('git', ['init', '-q', nested]); writeFileSync(join(nested, 'c.dart'), 'x'); spawnSync('git', ['-C', nested, 'add', 'c.dart']);
    r = await decide(n, 'cd nested && git commit -m x');
    assert(r.code === 0 && r.lines.some(l => l.includes('different repository')), 'U5c M1: a commit inside a nested repository is open', r.lines.join('\n'));
    r = await decide(n, 'git -C nested commit -m x');
    assert(r.code === 0 && r.lines.some(l => l.includes('different repository')), 'U5c M1: git -C <nested repo> commit is open', r.lines.join('\n'));
    rmSync(nested, { recursive: true, force: true });
    // M3: a broken folder opens, two packets for one branch block
    const bad = join(n.kgDir, 'state', 'pr', 'zz-broken'); mkdirSync(bad, { recursive: true }); writeFileSync(join(bad, 'packet.json'), '{ broken');
    r = await decide(n, 'git add -A && git commit -m x');
    assert(r.code === 0 && r.lines.some(l => l.startsWith('kg-pr-gate: not gated: commit:')), 'U5c M3: an unreadable packet folder opens the commit', r.lines.join('\n'));
    rmSync(bad, { recursive: true, force: true });
    gitc(n.root, 'checkout', '-q', '-f', n.branch);
    const dup = join(n.kgDir, 'state', 'pr', 'zz-dup'); cpSync(n.dir, dup, { recursive: true });
    const dj = readPacket(dup); dj.id = 'zz-dup'; writePacket(dup, dj);
    r = await decide(n, 'git add -A && git commit -m x');
    assert(r.code === 2 && r.lines.some(l => l.includes('claimed by packets')), 'U5c M3: an ambiguous branch still blocks', r.lines.join('\n'));
    rmSync(dup, { recursive: true, force: true });
    // R-4 (Epic knowle-rh8cloq): a linked worktree under .claude/worktrees/ is judged like the main checkout
    const wt = join(n.root, '.claude', 'worktrees', 'agent-x');
    gitc(n.root, 'worktree', 'add', '-q', '-b', 'feat/wt', wt, 'main');
    if (existsSync(join(wt, '.knowledge-graph', 'config.json'))) {
      require({ ...n, kgDir: join(wt, '.knowledge-graph') } as GoodPacket); // installed.json is untracked: the worktree needs its own
      writeFileSync(join(wt, 'lib', 'w.dart'), 'x'); gitc(wt, 'add', 'lib/w.dart');
      const hookOpts = { userFile: join(n.home, '.knowledge-graph', 'knowledge.json'), env: {} };
      r = await hookDecision({ command: 'git commit -m x', cwd: wt, sessionId: '' }, hookOpts);
      assert(r.code === 2 && r.lines[0] === NOPKT.replace('feat/nopkt', 'feat/wt'), 'R-4: a code commit in a linked worktree whose branch has no packet is blocked like the main checkout', r.code + '|' + r.lines.join('\n'));
      const mp = readPacket(n.dir); mp.branch = 'feat/wt'; writePacket(n.dir, mp);
      r = await hookDecision({ command: 'git commit -m x', cwd: wt, sessionId: '' }, hookOpts);
      assert(r.code === 0 && !r.lines.some(l => l.startsWith('commit: ')), "R-4: with a filled packet for the worktree's branch the commit passes", r.lines.join('\n'));
      mp.branch = n.branch; writePacket(n.dir, mp);
    } else assert(false, 'R-4: the fixture tracks .knowledge-graph/config.json (needed for a worktree test)');
    gitc(n.root, 'worktree', 'remove', '--force', wt);
    // D2: an old packet bound to the target branch itself still refuses a code commit there
    {
      gitc(n.root, 'checkout', '-q', '-f', 'main'); gitc(n.root, 'reset', '-q', '--hard');
      const tp = readPacket(n.dir); tp.branch = 'main'; writePacket(n.dir, tp);
      stage(n, 'lib/on-target.dart');
      r = await decide(n, 'git commit -m x');
      assert(r.code === 2 && r.lines.length === 1 && r.lines[0] === 'commit: main is the target branch | fix: git switch -c <type>/<slug>, then load the kg-work skill (bead, Epic reviewed by the person, kg change new), or move an existing packet with kg change rebind --branch <that branch>', 'D2: a packet bound to the target branch still blocks a code commit', r.lines.join('\n'));
      gitc(n.root, 'reset', '-q');
      stage(n, '.knowledge-graph/sync/chunks/z.json', '{}\n');
      r = await decide(n, 'git commit -m sync');
      assert(r.code === 0 && r.lines.length === 0, 'D2: a KG-data-only commit on the target branch with a bound packet passes', r.lines.join('\n'));
      gitc(n.root, 'reset', '-q', '--hard');
      stage(n, 'lib/on-target.dart');
      r = await decide(n, 'KG_PR_GATE_SKIP="d2 test" git commit -m x');
      assert(r.code === 0, 'D2: KG_PR_GATE_SKIP still bypasses', r.lines.join('\n'));
      gitc(n.root, 'reset', '-q', '--hard');
      tp.branch = n.branch; writePacket(n.dir, tp);
      gitc(n.root, 'checkout', '-q', '-f', 'feat/nopkt');
    }
    // D2 (review): the target-branch check does not wait for the packet lookup
    {
      const TL = 'commit: main is the target branch | fix: git switch -c <type>/<slug>, then load the kg-work skill (bead, Epic reviewed by the person, kg change new), or move an existing packet with kg change rebind --branch <that branch>';
      gitc(n.root, 'checkout', '-q', '-f', 'main'); gitc(n.root, 'reset', '-q', '--hard');
      const bad = join(n.kgDir, 'state', 'pr', 'zz-broken'); mkdirSync(bad, { recursive: true }); writeFileSync(join(bad, 'packet.json'), '{ broken');
      stage(n, 'lib/on-target.dart');
      r = await decide(n, 'git commit -m x');
      assert(r.code === 2 && r.lines[0] === TL, 'D2: a broken packet folder does not let a code commit on the target branch through', r.lines.join('\n'));
      rmSync(bad, { recursive: true, force: true });
      gitc(n.root, 'reset', '-q', '--hard');
      // a linked worktree on the target branch with no packet of its own
      gitc(n.root, 'checkout', '-q', '-f', 'feat/nopkt');
      const wt2 = join(n.home, 'wt2');
      gitc(n.root, 'worktree', 'add', '-q', wt2, 'main');
      if (existsSync(join(wt2, '.knowledge-graph', 'config.json'))) {
        require({ ...n, kgDir: join(wt2, '.knowledge-graph') } as GoodPacket);
        writeFileSync(join(wt2, 'lib', 'w2.dart'), 'x'); gitc(wt2, 'add', 'lib/w2.dart');
        r = await hookDecision({ command: 'git commit -m x', cwd: wt2, sessionId: '' }, { userFile: join(n.home, '.knowledge-graph', 'knowledge.json'), env: {} });
        assert(r.code === 2 && r.lines[0] === TL, 'D2: a linked worktree on the target branch is blocked, not opened', r.code + '|' + r.lines.join('\n'));
      } else assert(false, 'D2: the fixture tracks .knowledge-graph/config.json (needed for a worktree test)');
      gitc(n.root, 'worktree', 'remove', '--force', wt2);
      // a packet whose own target is its branch (not the setting): blocked too
      gitc(n.root, 'checkout', '-q', '-f', n.branch);
      const tq = readPacket(n.dir); const was = tq.target; tq.target = n.branch; writePacket(n.dir, tq);
      stage(n, 'lib/own-target.dart');
      r = await decide(n, 'git commit -m x');
      assert(r.code === 2 && r.lines[0] === `commit: ${n.branch} is the target branch | fix: git switch -c <type>/<slug>, then load the kg-work skill (bead, Epic reviewed by the person, kg change new), or move an existing packet with kg change rebind --branch <that branch>`, 'D2: a packet whose target is its own branch (not the setting) blocks', r.lines.join('\n'));
      gitc(n.root, 'reset', '-q', '--hard');
      tq.target = was; writePacket(n.dir, tq);
      gitc(n.root, 'checkout', '-q', '-f', 'feat/nopkt');
    }
    // LOWs
    gitc(n.root, 'checkout', '-q', '-f', 'feat/nopkt'); gitc(n.root, 'reset', '-q', '--hard');
    writeFileSync(join(n.root, 'lib', 'export.dart'), 'void changed() {}\n');
    r = await decide(n, 'git commit --dry-run -m x -a');
    assert(r.code === 0 && r.lines.length === 0, 'U5c: --dry-run is not judged', r.lines.join('\n'));
    r = await decide(n, 'git commit --pathspec-from-file=list.txt -m x');
    assert(r.code === 2 && r.lines[0] === NOPKT, 'U5c: --pathspec-from-file is judged like -a', r.lines.join('\n'));
    gitc(n.root, 'checkout', '-q', '--', 'lib/export.dart');
    // M4: enabled:false + required: KG data passes, code is blocked with the missing line
    const m = await makeGoodPacketCopy();
    try {
      const sp = join(m.kgDir, 'settings.json'); const ms = JSON.parse(readFileSync(sp, 'utf-8')); ms.pr.enabled = false; writeFileSync(sp, JSON.stringify(ms));
      require(m);
      stage(m, '.knowledge-graph/sync/chunks/m.json', '{}\n');
      r = await decide(m, 'git commit -m sync');
      assert(r.code === 0 && r.lines.length === 0, 'U5c M4: a KG-data-only commit passes although the flow is missing', r.lines.join('\n'));
      stage(m, 'lib/m.dart');
      r = await decide(m, 'git commit -m code');
      assert(r.code === 2 && r.lines.length === 1 && r.lines[0] === 'change flow missing: run kg init', 'U5c M4: a code commit is blocked with the missing line', r.lines.join('\n'));
    } finally { m.cleanup(); }

    // pushes are no longer judged by S6
    gitc(n.root, 'checkout', '-q', 'feat/nopkt');
    gitc(n.root, 'reset', '-q', '--hard');
    writeFileSync(join(n.root, 'lib', 'p.dart'), 'void p() {}\n'); gitc(n.root, 'add', 'lib/p.dart'); gitc(n.root, 'commit', '-q', '-m', 'p');
    for (const c of ['git push origin feat/nopkt', 'git push', 'git push --all', 'git push --mirror', 'git push origin HEAD']) {
      r = await decide(n, c);
      assert(r.code === 0 && r.lines.every(l => !l.startsWith('S6')), `U5c: ${c} no longer meets S6`, r.lines.join('\n'));
    }
  } finally { n.cleanup(); }
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: a KG-data-only pull request passes S0 (R-6, E-7)');
  const decide = (g: GoodPacket, command: string) =>
    hookDecision({ command, cwd: g.root, sessionId: '' }, { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
  const g = await makeGoodPacketCopy();
  try {
    gitc(g.root, 'checkout', '-q', 'main');
    gitc(g.root, 'checkout', '-q', '-b', 'chore/kg-sync');
    mkdirSync(join(g.kgDir, 'sync', 'chunks'), { recursive: true });
    writeFileSync(join(g.kgDir, 'sync', 'chunks', 'c1.json'), '{"sync_id":"c1"}\n');
    gitc(g.root, 'add', '-f', '.knowledge-graph/sync/chunks/c1.json');
    gitc(g.root, 'commit', '-q', '-m', 'chore(kg): sync');
    let r = await decide(g, 'gh pr create --title t --body b');
    assert(r.code === 0 && !r.lines.some(l => l.startsWith('S0')), 'R-6: gh pr create on a branch that changes KG data only passes (no S0)', r.lines.join('\n'));
    r = await decide(g, 'glab mr create --fill');
    assert(r.code === 0, 'R-6: glab mr create too', r.lines.join('\n'));
    writeFileSync(join(g.root, 'lib', 'other.dart'), 'void other() {}\n');
    gitc(g.root, 'add', 'lib/other.dart');
    gitc(g.root, 'commit', '-q', '-m', 'feat: other');
    r = await decide(g, 'gh pr create --title t --body b');
    assert(r.code === 2 && r.lines.some(l => l.startsWith('S0 packet: branch chore/kg-sync has no packet')), 'E-7: one more file and no packet: still blocked by S0', r.lines.join('\n'));
  } finally { g.cleanup(); }
}


/** The evidence file of a packet, synced from the checkout that holds its branch (the fixture's resync reads the main checkout's HEAD). */
async function resyncAt(g: GoodPacket, checkout: string): Promise<void> {
  const o = await openPacket({ root: checkout, packetId: g.id, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {}, parse: true });
  await syncEvidence(o, '');
}

/** Epic knowle-18kyfji: the gate judges what a command ACTS ON (its folder, its change), wherever the hook runs. Real repos, real linked worktrees. */
async function partF(): Promise<void> {
  console.error('\n📋 Part F: the gate judges the target of a command (knowle-18kyfji)');
  const NOPKT_LINE = (b: string) => `commit: ${b} has no packet | fix: load the kg-work skill (branch, bead, Epic reviewed by the person, kg change new <slug> --bead <ref>) before committing code`;
  const EXPORT_LINE = 'kg change export --draft --url <address>';
  const g = await makeGoodPacketCopy();
  const dirs: string[] = [];
  try {
    const opts = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} };
    const at = (cwd: string, command: string) => hookDecision({ command, cwd, sessionId: '' }, opts);
    const main = g.root;
    gitc(main, 'push', '-q', '-u', 'origin', g.branch);
    gitc(main, 'config', 'remote.origin.url', 'https://github.com/o/r.git');
    gitc(main, 'config', 'remote.origin.pushurl', g.repo.origin);
    writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    gitc(main, 'checkout', '-q', 'main');
    if (!existsSync(join(main, '.knowledge-graph', 'config.json'))) { assert(false, 'the fixture tracks .knowledge-graph/config.json (needed for a worktree test)'); return; }
    const wtIn = join(main, '.claude', 'worktrees', 'wb'); // a linked worktree inside the main checkout, branch with no packet
    const wtOut = join(g.home, 'wt-out');                    // and one outside it
    const wtGood = join(g.home, 'wt-good');                  // the worktree of the packet's own branch
    const wtDet = join(g.home, 'wt-det');                    // detached HEAD
    gitc(main, 'worktree', 'add', '-q', '-b', 'fix/wb', wtIn, 'main');
    gitc(main, 'worktree', 'add', '-q', '-b', 'fix/wo', wtOut, 'main');
    gitc(main, 'worktree', 'add', '-q', wtGood, g.branch);
    gitc(main, 'worktree', 'add', '-q', '--detach', wtDet, 'main');
    dirs.push(wtIn, wtOut, wtGood, wtDet);
    for (const w of [wtIn, wtOut, wtDet]) { writeFileSync(join(w, 'lib', 'w.dart'), 'void w() {}\n'); gitc(w, 'add', 'lib/w.dart'); }

    // ---- E-1, E-2, E-3, E-16: commits
    for (const [w, b] of [[wtIn, 'fix/wb'], [wtOut, 'fix/wo']] as const) {
      const inside = await at(w, 'git commit -m x');
      assert(inside.code === 2 && inside.lines[0] === NOPKT_LINE(b), `E-1: a commit inside ${b}'s worktree is blocked (baseline)`, inside.lines.join('\n'));
      const cd = await at(main, `cd ${w} && git commit -m x`);
      const dash = await at(main, `git -C ${w} commit -m x`);
      assert(cd.code === 2 && cd.lines.join('\n') === inside.lines.join('\n'), `E-1: cd ${b}'s worktree && git commit, from the main checkout, gives the same block`, cd.code + '|' + cd.lines.join('\n'));
      assert(dash.code === 2 && dash.lines.join('\n') === inside.lines.join('\n'), `E-1: git -C ${b}'s worktree commit gives the same block`, dash.code + '|' + dash.lines.join('\n'));
    }
    const rel = await at(wtIn, 'cd ../../.. && git commit -m x');
    assert(rel.code === 0 || rel.code === 2, 'a cd to a folder of the same repository is resolved (no crash)');
    let r = await at(main, `git -C ${wtDet} commit -m x`);
    assert(r.code === 0 && !r.lines.some(l => l.startsWith('commit:')), 'E-3: a commit into a worktree with no branch checked out passes as today', r.code + '|' + r.lines.join('\n'));
    const other = join(g.home, 'other-repo'); mkdirSync(other); dirs.push(other);
    spawnSync('git', ['init', '-q', other]); writeFileSync(join(other, 'c.dart'), 'x'); spawnSync('git', ['-C', other, 'add', 'c.dart']);
    r = await at(main, `git -C ${other} commit -m x`);
    assert(r.code === 0 && r.lines.some(l => l.includes('different repository')), 'E-3: a commit into another repository passes with a note', r.lines.join('\n'));
    gitc(main, 'reset', '-q');
    mkdirSync(join(wtIn, '.knowledge-graph', 'sync', 'chunks'), { recursive: true });
    gitc(wtIn, 'reset', '-q'); writeFileSync(join(wtIn, '.knowledge-graph', 'sync', 'chunks', 'z.json'), '{}\n'); gitc(wtIn, 'add', '-f', '.knowledge-graph/sync/chunks/z.json');
    r = await at(main, `git -C ${wtIn} commit -m sync`);
    assert(r.code === 0 && r.lines.length === 0, 'E-16: a commit of KG data only into a worktree with no packet still passes', r.lines.join('\n'));
    gitc(wtIn, 'reset', '-q'); gitc(wtIn, 'add', 'lib/w.dart');
    const mp = readPacket(g.dir);
    mp.branch = 'fix/wb'; writePacket(g.dir, mp); // AC-2: the worktree's branch gets a filled packet
    r = await at(main, `cd ${wtIn} && git commit -m x`);
    assert(r.code === 0 && !r.lines.some(l => l.startsWith('commit:')), "AC-2: with a filled packet for the worktree's branch a commit run from the main checkout passes", r.code + '|' + r.lines.join('\n'));
    mp.branch = g.branch; writePacket(g.dir, mp);

    // ---- the change commands
    const setChange = async (url: string, opened_at = '2026-12-16T10:00:00.000Z') => { const p = readPacket(g.dir); p.change = { url, opened_at }; writePacket(g.dir, p); await resyncAt(g, wtGood); };
    const setUrgent = (on: boolean) => { const p = readPacket(g.dir); if (on) p.urgent = { words: 'urgent: bulk export is broken', at: new Date().toISOString(), sha256: 'a'.repeat(64) }; else delete p.urgent; delete p.review; writePacket(g.dir, p); };
    const U1 = (ls: string[]) => ls.some(l => l.startsWith('U1 ') && l.includes('one review before merge'));
    const URL36 = 'https://github.com/o/r/pull/36';
    await setChange(URL36); setUrgent(true);
    // E-4, E-5-ish: an urgent change with no review, by number, address, merge, auto-merge, glab, title edit
    for (const c of ['gh pr ready 36', 'gh pr ready https://github.com/o/r/pull/36/files', 'gh pr merge 36', 'gh pr merge 36 --auto', 'glab mr update 36 --ready', 'glab mr merge 36', 'glab mr update 36 --title "Fix x"',  `gh pr ready '#36'`]) {
      r = await at(main, c);
      assert(r.code === 2 && U1(r.lines), `E-4: ${c} from the main checkout is blocked naming the missing review`, r.code + '|' + r.lines.join('\n'));
    }
    // [PB-1] unquoted #36 is a shell comment: the command has no argument and acts on the checked-out branch
    r = await at(main, 'gh pr ready #36');
    assert(r.code === 2 && r.lines.some(l => l.startsWith('S0 packet: branch main has no packet')) && !U1(r.lines), 'PB-1: gh pr ready #36 from the main checkout is judged as gh pr ready (main has no packet), not as change 36', r.code + '|' + r.lines.join('\n'));
    r = await at(main, `cd ${wtGood} && gh pr merge #36`);
    assert(r.code === 2 && U1(r.lines), 'PB-1: cd <packet worktree> && gh pr merge #36 is judged for the checked-out branch (its urgent packet)', r.code + '|' + r.lines.join('\n'));
    r = await at(wtIn, 'gh pr ready 36'); // E-23: from a different linked worktree
    assert(r.code === 2 && U1(r.lines), 'E-23: from inside another linked worktree the packet is still found (main checkout KG folder)', r.code + '|' + r.lines.join('\n'));
    for (const c of ['gh pr ready --undo', 'glab mr update 36 --draft', 'gh pr merge 36 --disable-auto', 'gh pr create --draft', 'gh pr create -d', 'glab mr create --draft', 'glab mr update 36 --title "Draft: x"', 'glab mr update 36 --title "(Draft) x"', 'glab mr update 36 --title "wip: x"', 'glab mr update 36 --title "[draft] x"']) {
      r = await at(main, c);
      assert(r.code === 0, `E-11/E-19: ${c} passes against an unreviewed urgent packet`, r.code + '|' + r.lines.join('\n'));
    }
    // E-8, E-23: no number named: the branch the command names, or the branch checked out where it runs
    for (const c of [`cd ${wtGood} && gh pr ready`, `cd ${wtGood} && gh pr merge`, `cd ${wtGood} && gh pr create`, `gh pr create --head ${g.branch}`, `glab mr create --source-branch ${g.branch}`, `gh pr ready ${g.branch}`, `gh pr merge ${g.branch}`]) {
      r = await at(main, c);
      assert(r.code === 2 && U1(r.lines), `E-8: ${c} is judged for ${g.branch}'s packet`, r.code + '|' + r.lines.join('\n'));
    }
    r = await at(wtIn, `cd ${wtGood} && gh pr ready`);
    assert(r.code === 2 && U1(r.lines), 'E-23: cd into the packet worktree from another worktree is judged for the packet', r.code + '|' + r.lines.join('\n'));
    // E-12: chained
    r = await at(main, `git -C ${wtOut} commit -m x && gh pr ready 36`);
    assert(r.code === 2 && r.lines.some(l => l.includes('fix/wo has no packet')) && U1(r.lines), 'E-12: both commands of a chained line are judged', r.lines.join('\n'));
    // E-5, BR-3: a number nobody recorded
    for (const c of ['gh pr ready 37', 'gh pr merge 37', 'glab mr update 37 --ready', 'glab mr merge 37', 'gh pr ready https://github.com/o/r/pull/37']) {
      r = await at(main, c);
      assert(r.code === 2 && r.lines.length === 1 && r.lines[0].includes(EXPORT_LINE), `E-5: ${c}: no packet recorded it, blocked with the export line`, r.code + '|' + r.lines.join('\n'));
    }
    // Epic knowle-8fcunma E-7: the line says the export is its own call (the gate judges the whole command line before any part runs)
    for (const c of ['gh pr ready 45', 'gh pr merge 45']) {
      r = await at(main, c);
      assert(r.code === 2 && r.lines.length === 1 && r.lines[0].includes('--url <address>') && r.lines[0].includes('as its own call'), `E-7 (newcomer-cli): ${c}: blocked, and the line names the export and "as its own call"`, r.code + '|' + r.lines.join('\n'));
    }
    // E-5, E-15, E-21: another repository
    const tmpOther = other;
    for (const c of ['gh pr ready 36 -R other/repo', 'gh pr ready https://github.com/other/repo/pull/36', 'gh pr merge 36 --repo other/repo', `cd ${tmpOther} && gh pr ready 36`, 'GH_REPO=other/repo gh pr ready 36', 'glab mr merge 36 -R other/repo']) {
      r = await at(main, c);
      assert(r.code === 0 && !r.lines.some(l => l.startsWith('U1')), `E-5/E-15: ${c} belongs to another repository and passes`, r.code + '|' + r.lines.join('\n'));
    }
    r = await at(main, 'gh pr ready 36 -R O/R');
    assert(r.code === 2 && U1(r.lines), 'E-5: owner and name are compared without letter case', r.code + '|' + r.lines.join('\n'));
    await setChange('https://github.com/other/repo/pull/36');
    r = await at(main, 'gh pr ready 36');
    assert(r.code === 2 && r.lines[0].includes(EXPORT_LINE) && !U1(r.lines), "E-21: another repository's recorded pull/36 is not this repository's change 36", r.code + '|' + r.lines.join('\n'));
    await setChange(URL36);

    // E-17, E-18: a non-urgent packet that fails, and S2 for the judged branch
    setUrgent(false);
    const gateNow = await runGate({ root: wtGood, branch: g.branch, sessionId: '', userFile: opts.userFile, env: {} });
    assert(gateNow.exitCode === 0, 'baseline: the fixture packet passes the gate', gateNow.lines.join('\n'));
    r = await at(main, 'gh pr ready 36');
    assert(r.code === 0, 'AC-9: a passing non-urgent packet is marked ready by number from the main checkout', r.code + '|' + r.lines.join('\n'));
    r = await at(wtIn, `cd ${wtGood} && gh pr create`);
    assert(r.code === 0, 'AC-9: non-draft gh pr create from the branch of a passing packet passes', r.code + '|' + r.lines.join('\n'));
    r = await at(main, 'gh pr merge 36');
    assert(r.code === 0, 'AC-9: a passing recorded change merges by number', r.code + '|' + r.lines.join('\n'));
    writeFileSync(join(wtGood, 'lib', 'unpushed.dart'), 'void u() {}\n'); gitc(wtGood, 'add', '-A'); gitc(wtGood, 'commit', '-q', '-m', 'unpushed');
    r = await at(main, 'gh pr ready 36');
    assert(r.code === 2 && r.lines.some(l => l.startsWith(`S2 branch ${g.branch}`)), "E-18: S2 judges the packet's branch (not the main checkout's pushed one)", r.code + '|' + r.lines.join('\n'));
    gitc(wtGood, 'reset', '-q', '--hard', 'HEAD~1');
    unlinkSync(join(g.dir, 'TODO.md'));
    const failing = await runGate({ root: wtGood, branch: g.branch, sessionId: '', userFile: opts.userFile, env: {} });
    r = await at(main, 'gh pr ready 36');
    assert(r.code === 2 && failing.lines.length > 0 && failing.lines.every(l => r.lines.includes(l)), "E-17: a failing non-urgent packet is blocked from the main checkout with the lines kg pr gate prints on its branch", r.code + '|' + r.lines.join('\n'));
    r = await at(main, 'gh pr merge 36');
    assert(r.code === 2 && failing.lines.every(l => r.lines.includes(l)), 'E-24: the merge form of the same failure', r.lines.join('\n'));
  } finally { for (const d of dirs) { try { gitc(g.root, 'worktree', 'remove', '--force', d); } catch { /* not a worktree */ } } g.cleanup(); }
}

/** Epic knowle-18kyfji: merge needs a recorded number, no packet, duplicates, an urgent change with its review, no pull-request remote. */
async function partG(): Promise<void> {
  console.error('\n📋 Part G: merge without a number, no packet, duplicate records, a reviewed urgent change (knowle-18kyfji)');
  const EXPORT_LINE = 'kg change export --draft --url <address>';
  const g = await makeGoodPacketCopy();
  const dirs: string[] = [];
  try {
    const opts = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} };
    const at = (cwd: string, command: string) => hookDecision({ command, cwd, sessionId: '' }, opts);
    const main = g.root;
    gitc(main, 'push', '-q', '-u', 'origin', g.branch);
    gitc(main, 'config', 'remote.origin.url', 'https://github.com/o/r.git');
    gitc(main, 'config', 'remote.origin.pushurl', g.repo.origin);
    gitc(main, 'checkout', '-q', 'main');
    const wtGood = join(g.home, 'wt-good'); const wtNone = join(g.home, 'wt-none'); const wtDet = join(g.home, 'wt-det');
    gitc(main, 'worktree', 'add', '-q', wtGood, g.branch);
    gitc(main, 'worktree', 'add', '-q', '-b', 'fix/none', wtNone, 'main');
    gitc(main, 'worktree', 'add', '-q', '--detach', wtDet, 'main');
    dirs.push(wtGood, wtNone, wtDet);
    const U1 = (ls: string[]) => ls.some(l => l.startsWith('U1 ') && l.includes('one review before merge'));
    const setChange = async (url: string, opened_at = '') => { const p = readPacket(g.dir); p.change = { url, opened_at }; writePacket(g.dir, p); await resyncAt(g, wtGood); };
    const URL36 = 'https://github.com/o/r/pull/36';
    // E-10, E-20: a merge through a branch needs the change number its packet recorded
    let r = await at(main, `cd ${wtGood} && gh pr merge`);
    assert(r.code === 2 && r.lines.length === 1 && r.lines[0].includes(EXPORT_LINE), 'E-10: gh pr merge with no argument, packet passes, no number recorded: blocked with the export line', r.code + '|' + r.lines.join('\n'));
    for (const c of [`gh pr merge ${g.branch}`, `glab mr merge ${g.branch}`]) {
      r = await at(main, c);
      assert(r.code === 2 && r.lines.length === 1 && r.lines[0].includes(EXPORT_LINE), `E-20: ${c}: same`, r.code + '|' + r.lines.join('\n'));
    }
    for (const c of [`cd ${wtGood} && gh pr ready`, `gh pr create --head ${g.branch}`]) {
      r = await at(main, c);
      assert(r.code === 0, `${c}: marking ready or opening needs no recorded number`, r.code + '|' + r.lines.join('\n'));
    }
    await setChange(URL36, '2026-12-16T10:00:00.000Z');
    r = await at(main, `cd ${wtGood} && gh pr merge`);
    assert(r.code === 0, 'E-10: after the number is recorded the same merge passes', r.code + '|' + r.lines.join('\n'));
    // E-9, E-20: a branch with no packet, and a detached HEAD
    for (const c of [`cd ${wtNone} && gh pr ready`, `cd ${wtNone} && gh pr merge`, 'gh pr merge fix/none', 'gh pr create --head fix/none', 'glab mr create --source-branch fix/none']) {
      r = await at(main, c);
      assert(r.code === 2 && r.lines.some(l => l.startsWith('S0 packet: branch fix/none has no packet | fix: kg change new <slug> --bead <ref>')) && !r.lines.some(l => l.includes(EXPORT_LINE)), `E-9/E-24: ${c}: the no-packet line, not the export line`, r.code + '|' + r.lines.join('\n'));
    }
    for (const c of [`cd ${wtDet} && gh pr ready`, `cd ${wtDet} && gh pr merge`]) {
      r = await at(main, c);
      assert(r.code === 0, `E-9/E-20: ${c}: no branch and no change named passes as today`, r.code + '|' + r.lines.join('\n'));
    }
    // E-7: two packets recorded change 36
    const dup = join(g.kgDir, 'state', 'pr', 'zz-dup'); cpSync(g.dir, dup, { recursive: true });
    const setDup = (opened_at: string) => { const d = readPacket(dup); d.id = 'zz-dup'; d.branch = 'feat/dup'; d.change = { url: URL36, opened_at }; writePacket(dup, d); };
    setDup('2026-12-16T11:00:00.000Z'); // newer, and its branch does not exist: it fails
    r = await at(main, 'gh pr ready 36');
    assert(r.code === 2 && !r.lines.some(l => l.includes('with the same record time')), 'E-7: of two packets the newer record counts (the newer one fails)', r.code + '|' + r.lines.join('\n'));
    setDup('2026-12-16T09:00:00.000Z'); // older: the good packet (10:00) now counts and passes
    r = await at(main, 'gh pr ready 36');
    assert(r.code === 0, 'E-7: the newer record is the good packet: it passes although the older one would fail', r.code + '|' + r.lines.join('\n'));
    setDup('');
    r = await at(main, 'gh pr ready 36');
    assert(r.code === 0, 'E-7: a packet recorded before record times existed (no time) counts as oldest', r.code + '|' + r.lines.join('\n'));
    setDup('2026-12-16T10:00:00.000Z');
    r = await at(main, 'gh pr ready 36');
    assert(r.code === 2 && r.lines.length === 1 && r.lines[0].includes(g.id) && r.lines[0].includes('zz-dup'), 'E-7: equal record times block, naming both packets', r.code + '|' + r.lines.join('\n'));
    setDup(''); await setChange(URL36, '');
    r = await at(main, 'gh pr merge 36');
    assert(r.code === 2 && r.lines.length === 1 && r.lines[0].includes(g.id) && r.lines[0].includes('zz-dup'), 'E-7: no record time on both blocks, naming both packets', r.code + '|' + r.lines.join('\n'));
    rmSync(dup, { recursive: true, force: true });
    await setChange(URL36, '2026-12-16T10:00:00.000Z');
    // E-22: an urgent packet WITH the person's review passes from anywhere
    const o = await openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile: opts.userFile, env: {} });
    const bead = (await readBead(o.project, g.beadRef, '')).bead;
    const up = readPacket(g.dir);
    up.urgent = { words: 'urgent: bulk export is broken', at: new Date().toISOString(), sha256: 'a'.repeat(64) };
    delete up.review; writePacket(g.dir, up);
    r = await at(main, 'gh pr ready 36');
    assert(r.code === 2 && r.lines.some(l => l.startsWith('U1')), 'E-22: baseline: the urgent packet without review is blocked', r.lines.join('\n'));
    const o2 = await openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile: opts.userFile, env: {} });
    const diff = diffHash(g.root, 'origin', g.target, { head: g.branch });
    up.review = { words: 'ok, merge it', at: new Date().toISOString(), session: 'lead', sha256: 'b'.repeat(64), packet_hash: packetHash(o2, bead?.contentSha256 ?? null), diff_hash: diff.hash } as never;
    writePacket(g.dir, up);
    for (const c of ['gh pr ready 36', 'gh pr merge 36', `cd ${wtGood} && gh pr ready`, `cd ${wtGood} && gh pr merge`]) {
      r = await at(main, c);
      assert(r.code === 0, `E-22: ${c} passes for an urgent packet with the person's review`, r.code + '|' + r.lines.join('\n'));
    }
    // PB-4: an equals sign after a short flag still names the repository
    delete up.review; writePacket(g.dir, up);
    for (const c of ['gh pr ready 36 -R=other/repo', 'gh pr ready 36 --repo=other/repo', 'gh pr -R other/repo ready 36', 'gh -R other/repo pr merge 36']) {
      r = await at(main, c);
      assert(r.code === 0 && !r.lines.some(l => l.startsWith('U1')), `PB-4: ${c} names another repository and passes`, r.code + '|' + r.lines.join('\n'));
    }
    for (const c of ['gh pr ready 36 -R=o/r', 'gh pr -R o/r merge 36', 'glab mr accept 36', 'glab mr merge 36 -s']) {
      r = await at(main, c);
      assert(r.code === 2 && U1(r.lines), `PB-3/PB-4: ${c} is judged for this repository's packet`, r.code + '|' + r.lines.join('\n'));
    }
    // E-6: no pull-request remote
    gitc(main, 'remote', 'remove', 'origin');
    for (const c of ['gh pr ready https://github.com/o/r/pull/36', 'gh pr ready 36 -R=other/repo']) {
      r = await at(main, c);
      assert(r.code === 2 && U1(r.lines), `PB-4: with no pull-request remote ${c} is judged (the address names the repository of the packet)`, r.code + '|' + r.lines.join('\n'));
    }
    r = await at(main, 'gh pr ready https://github.com/x/y/pull/36');
    assert(r.code === 2 && r.lines[0].includes(EXPORT_LINE) && !U1(r.lines), "PB-4: with no remote another repository's address is not the packet's change", r.code + '|' + r.lines.join('\n'));
    for (const c of ['gh pr ready 36', 'gh pr ready 36 -R other/repo', `cd ${wtGood} && gh pr merge`]) {
      r = await at(main, c);
      assert(r.code === 2 && r.lines.some(l => l.startsWith('U1')), `E-6: with no pull-request remote, ${c} is still judged`, r.code + '|' + r.lines.join('\n'));
    }
  } finally { for (const d of dirs) { try { gitc(g.root, 'worktree', 'remove', '--force', d); } catch { /* gone */ } } g.cleanup(); }
}

/** [PB-5] withBranchCheckout's throwaway path: a real branch that is checked out nowhere, judged from the main checkout. */
async function partH(): Promise<void> {
  console.error('\n📋 Part H: a branch checked out nowhere is judged in a throwaway worktree (PB-5)');
  const g = await makeGoodPacketCopy();
  // The throwaway worktree is made in tmpdir() (gate-target.ts). Counting kg-gate-* folders in the machine's shared temp folder
  // also counts those of every other process (another session's hook or test run makes and removes its own while this one
  // looks: dogfood, flaky PB-5 on 2026-12-16). A private TMPDIR is the folder only this test writes to.
  const sharedTmp = process.env.TMPDIR;
  const privateTmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-hook-h-')));
  process.env.TMPDIR = privateTmp;
  try {
    const opts = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} };
    const at = (command: string) => hookDecision({ command, cwd: g.root, sessionId: '' }, opts);
    const main = g.root;
    gitc(main, 'push', '-q', '-u', 'origin', g.branch);
    gitc(main, 'config', 'remote.origin.url', 'https://github.com/o/r.git');
    gitc(main, 'config', 'remote.origin.pushurl', g.repo.origin);
    gitc(main, 'checkout', '-q', 'main'); // the packet's branch is now checked out nowhere
    assert(gitc(main, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).length === 1 && !gitc(main, 'worktree', 'list', '--porcelain').includes(g.branch), 'the packet branch exists and is checked out in no folder');
    const stale = () => readdirSync(tmpdir()).filter(n => n.startsWith('kg-gate-')).sort();
    const before = stale();
    const wts = () => gitc(main, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).length;
    let r = await at(`gh pr create --head ${g.branch}`);
    assert(r.code === 0, 'PB-5: a passing packet on a branch checked out nowhere passes (judged in a throwaway worktree)', r.code + '|' + r.lines.join('\n'));
    assert(wts() === 1 && stale().join() === before.join(), 'PB-5: the throwaway worktree and its folder are gone after a pass', `${wts()} worktrees; new folders: ${stale().filter(n => !before.includes(n)).join()}`);
    const p = readPacket(g.dir); p.urgent = { words: 'urgent: bulk export is broken', at: new Date().toISOString(), sha256: 'a'.repeat(64) }; writePacket(g.dir, p);
    r = await at(`gh pr create --head ${g.branch}`);
    assert(r.code === 2 && r.lines.some(l => l.startsWith('U1')), 'PB-5: the same branch with an urgent packet without review is blocked', r.code + '|' + r.lines.join('\n'));
    assert(wts() === 1 && stale().join() === before.join(), 'PB-5: the throwaway worktree and its folder are gone after a block', `${wts()} worktrees; new folders: ${stale().filter(n => !before.includes(n)).join()}`);
    unlinkSync(join(g.dir, 'TODO.md'));
    r = await at(`gh pr ready ${g.branch}`);
    assert(r.code === 2 && r.lines.some(l => l.startsWith('P1 slot 3 TODO.md')), "PB-5: a packet that fails kg pr gate is blocked with the gate's own lines", r.code + '|' + r.lines.join('\n'));
    assert(wts() === 1 && stale().join() === before.join(), 'PB-5: and the worktree is gone again', `${wts()} worktrees`);
  } finally {
    if (sharedTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = sharedTmp;
    rmSync(privateTmp, { recursive: true, force: true });
    g.cleanup();
  }
}



/**
 * [Epic knowle-nxvw46h, R-6, R-7, E-6, E-7, E-11, E-15] The hook of the change flow, old and new, run through the real kg
 * (dist/cli.js on PATH as `kg`). The old hook is a copy of the one upcoz-mobile has installed (version ee11d80481c4); the new one
 * is what setup-hooks.sh generates now. Both must block with the marker line and reasons that name `kg change`, both keep
 * calling `kg pr gate --hook` (so a teammate's older kg still gates), and neither judges `kg change new` / `kg pr new`.
 */
async function partI(): Promise<void> {
  console.error('\n📋 Part I: the old and the new hook through the real kg (R-6, R-7)');
  if (spawnSync('jq', ['--version']).status !== 0) { assert(false, 'jq is installed (required by setup-hooks.sh)'); return; }
  const OLD = join(ROOT, 'scripts', 'fixtures', 'kg-pr-gate-ee11d80481c4.sh');
  assert(contentVersion(readFileSync(OLD, 'utf-8')) === 'ee11d80481c4', 'the fixture is the hook upcoz-mobile has installed (version ee11d80481c4)');
  const proj = installProject();
  const NEW = join(proj, '.claude', 'hooks', 'kg-pr-gate.sh');
  const newText = readFileSync(NEW, 'utf-8');
  assert(/kg pr gate --hook 2>&1 >\/dev\/null\)/.test(newText) && !/kg change gate/.test(newText), 'R-7: the generated call line is still kg pr gate --hook');
  assert(newText.includes('case "$ERR" in *"kg-pr-gate: blocked"*) exit 2') && !/PR flow|PR spec|\bPR\b/.test(newText), 'R-7: the marker match is as it was, the comments say change flow');
  const bin = realpathSync(mkdtempSync(join(tmpdir(), 'kg-hook-i-bin-')));
  writeExe(join(bin, 'kg'), `#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, 'dist', 'cli.js')}" "$@"\n`);
  const stubBin = realpathSync(mkdtempSync(join(tmpdir(), 'kg-hook-i-old-')));
  // a kg from before the change: it has the gate under its old name and no `change`
  writeExe(join(stubBin, 'kg'), `#!/bin/sh\nif [ "$1 $2 $3" = "pr gate --hook" ]; then cat >/dev/null; echo "kg-pr-gate: blocked" >&2; echo "S0 packet: branch x has no packet | fix: kg pr new <slug> --bead <ref>" >&2; exit 2; fi\necho "Unknown command: $1" >&2\nexit 2\n`);
  const g = await makeGoodPacketCopy({ prefix: 'kg-hook-i-' });
  const h = await makeGoodPacketCopy({ prefix: 'kg-hook-i-' });
  try {
    const run = (hook: string, g2: GoodPacket, command: string, path: string) => spawnSync('bash', [hook], {
      cwd: g2.root, input: bashJson(command, g2.root), encoding: 'utf-8',
      env: { ...g2.env, PATH: `${path}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: g2.root, KG_RUN_EXTRA_PATH: '' },
    });
    // g: the flow is required (kg-work recorded), a branch with no packet, a tracked code file changed
    writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    gitc(g.root, 'checkout', '-q', '-b', 'feat/nopkt', 'main');
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void exportInvoices() { /* nopkt */ }\n');
    // h: a packet that fails the gate (its task file is gone) on its own branch
    unlinkSync(join(h.dir, 'TODO.md'));
    const blocked = (r: ReturnType<typeof run>, reason: RegExp, name: string): void => {
      const lines = r.stderr.split('\n');
      const at = lines.indexOf('kg-pr-gate: blocked');
      const first = lines.findIndex(l => reason.test(l));
      assert(r.status === 2 && at >= 0 && first > at, `${name}: exit 2, the marker on its own line, then the reasons`, `${r.status}\n${r.stderr}`);
      assert(!/\bkg pr (new|lint|evidence|export|validate|tick)\b/.test(r.stderr.replace('kg-pr-gate', '')), `${name}: the reasons name kg change, never kg pr`, r.stderr);
    };
    for (const [label, hook] of [['old hook (ee11d80481c4)', OLD], ['new hook', NEW]] as const) {
      blocked(run(hook, g, 'git commit -am x', bin), /kg change new <slug> --bead <ref>/, `E-6/E-7 ${label}: a code commit with no packet`);
      blocked(run(hook, h, 'gh pr create --title x', bin), /^P1 slot 3 TODO\.md.*kg change lint/, `E-6/E-7 ${label}: a non-draft gh pr create on a failing packet`);
      for (const cmd of ['kg change new x --bead y', 'kg pr new x --bead y']) {
        const r = run(hook, g, cmd, bin);
        assert(r.status === 0 && r.stdout === '' && r.stderr === '', `E-15 ${label}: "${cmd}" passes with no line`, `${r.status} ${r.stdout}${r.stderr}`);
      }
    }
    // E-11: a kg from before this change on PATH, with the new hook: the call is the old name, so it still gates
    const old = run(NEW, g, 'git commit -am x', stubBin);
    assert(old.status === 2 && old.stderr.includes('kg-pr-gate: blocked') && old.stderr.includes('S0 packet'), 'E-11: an older kg on PATH with the new hook still blocks', `${old.status} ${old.stderr}`);
  } finally { g.cleanup(); h.cleanup(); rmSync(proj, { recursive: true, force: true }); rmSync(bin, { recursive: true, force: true }); rmSync(stubBin, { recursive: true, force: true }); }
}

await partC();
await partD();
await partE();
await partF();
await partG();
await partH();
await partI();
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
