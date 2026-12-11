#!/usr/bin/env npx tsx
/**
 * The PR gate hook (spec 9.4, tests 14.5 row b).
 *   Part A (task B1): command recognition, pure.
 *   Part B (task B2): the installed shell script, the installer, the remover, kg doctor (needs bash, jq; doctor needs `npm run build`).
 *   Part C (task B7): the hook's decision on real packets (scratch repos), in-process and through `kg pr gate --hook`.
 */
import { analyzeCommand, isDraftTitle, type HookAction } from '../src/pr/hook-commands.js';
import { splitSegments } from '../src/pr/gate-hook.js';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync, realpathSync, unlinkSync } from 'fs';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { tmpdir } from 'os';
import { cpSync } from 'fs';
import { makeGoodPacket, withRefs, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { hookDecision, packetHash } from '../src/pr/gate.js';
import { openPacket } from '../src/pr/packet-store.js';
import { runLint } from '../src/pr/lint.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { shippedTemplatesDir } from '../src/pr/templates.js';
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
  assert(analyzeCommand('git commit -m "... gh pr ready ..."').actions.length === 0, 'a commit message that mentions gh pr ready is not a command');
  assert(analyzeCommand("echo 'a; gh pr ready' | cat").actions.length === 0, 'single quotes hide a ;');
  const hd = "git commit -F - <<'EOF'\nsubject\n\ngh pr ready\nEOF\ngh pr create";
  const heredoc = analyzeCommand(hd);
  assert(heredoc.actions.length === 1 && heredoc.actions[0].kind === 'open', 'a heredoc body is skipped; the command after it counts', show(hd));
  assert(analyzeCommand('git status').actions.length === 0 && analyzeCommand('ls -la; echo hi').actions.length === 0, 'no trigger: no action');
  const red = one('git push origin feat/x 2>&1 | tail -1');
  assert(red?.kind === 'push' && red.refspecs.length === 1 && red.refspecs[0].src === 'feat/x' && red.refspecs[0].dst === 'feat/x', 'a redirection is not a refspec', show('git push origin feat/x 2>&1 | tail -1'));

  let a = one('glab mr create --fill');
  assert(a?.kind === 'open' && a.tool === 'glab mr create' && !a.draft && a.pushes, 'glab mr create --fill opens and pushes');
  assert(one('glab mr create -f')?.pushes === true && one('glab mr create --push --title x')?.pushes === true, '-f and --push push too');
  assert(one('glab mr create --title x')?.pushes === false, 'without --push / --fill / -f it does not push');
  assert(one('glab mr create --draft')?.draft === true && one('glab mr create --wip')?.draft === true, '--draft and --wip are drafts');
  assert(one('glab mr create -t "Draft: x"')?.draft === true && one('glab mr create --title=WIP:x')?.draft === true && one('glab mr create -t "(Draft) y"')?.draft === true, 'a draft title prefix makes a draft');
  assert(one('glab mr create -t "Fix the draft"')?.draft === false, 'a title that only contains the word is not a draft');
  assert(one('glab mr create -s feat/y --fill')?.branch === 'feat/y' && one('glab mr create --source-branch=feat/z')?.branch === 'feat/z', '-s / --source-branch name the branch');
  assert(one('glab mr create -R acme/other')?.repo === 'acme/other', '-R names the repository');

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
  assert(analyzeCommand('glab mr update 23 --title x').actions.length === 0, 'an update without --ready is not gated');
  assert(one('gh pr ready')?.kind === 'ready' && one('gh pr ready 12')?.changeRef === '12', 'gh pr ready [number]');
  assert(one('gh pr ready https://github.com/acme/app/pull/12')?.changeRef === 'https://github.com/acme/app/pull/12', 'gh pr ready <url>');
  assert(one('gh pr ready feat/b')?.branch === 'feat/b' && one('gh pr ready feat/b')?.changeRef === null, 'gh pr ready <branch>');
  assert(analyzeCommand('gh pr ready --undo').actions.length === 0, 'gh pr ready --undo converts to draft: not gated');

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
  writeFileSync(join(bin, 'kg'), `#!/bin/bash\n{ echo "ARGS: $*"; echo "STDIN: $(cat)"; } >> "${log}"\necho "fake kg says no" >&2\n[ "\${FAKE_KG_EXIT:-0}" = 2 ] && [ -z "\${FAKE_KG_NOMARK:-}" ] && echo "kg-pr-gate: blocked" >&2\nexit "\${FAKE_KG_EXIT:-0}"\n`);
  chmodSync(join(bin, 'kg'), 0o755);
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
    r = run('gh pr ready', 2, '/usr/bin:/bin');
    assert(r.status === 0 && r.stderr.includes('kg-pr-gate: not gated: kg is not on PATH'), 'no kg on PATH: exit 0 with one line');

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

partB();
async function partC(): Promise<void> {
  console.error('\n📋 Part C: the decision on real packets (task B7)');
  const decide = (g: GoodPacket, command: string, cwd = g.root) =>
    hookDecision({ command, cwd, sessionId: '' }, { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
  const reprove = async (g: GoodPacket) => { await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); await g.resync(); };
  const short = (h: string) => h.replace(/^sha256:/, '').slice(0, 12);

  const g = await makeGoodPacket();
  try {
    gitc(g.root, 'push', '-q', '-u', 'origin', g.branch);
    let r = await decide(g, 'gh pr create --title x');
    assert(r.code === 0 && r.lines.length === 0, 'complete and pushed: gh pr create passes silently', r.lines.join('\n'));
    assert((await decide(g, 'glab mr create --fill')).code === 0, 'complete: glab mr create --fill passes');
    assert((await decide(g, 'git status')).code === 0 && (await decide(g, 'git commit -m "x gh pr ready y"')).lines.length === 0, 'no judged command: pass, no line');
    assert((await decide(g, 'gh pr create', join(g.root, 'lib'))).code === 0, 'a hook cwd in a subfolder is gated like the root');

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
    assert(r.code === 2 && r.lines.some(l => l.startsWith(`S3 push: feat/bulk-export was handed over for diff ${short(handed)}, this push makes it ${short(nowHash)} | fix: kg pr evidence run`)), 'a push that changes a change handed over as ready: S3', r.lines.join('\n'));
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

  const i = await makeGoodPacket();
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
    assert(r.code === 0 && r.lines[0] === 'kg-pr-gate: not gated: !23 is not recorded for feat/bulk-export; record it with kg pr export --draft --url <address>', 'a number while none is recorded: open with the note', r.lines.join('\n'));
    const p = readPacket(i.dir); p.change.url = 'https://gitlab.example/g/p/-/merge_requests/23'; writePacket(i.dir, p);
    assert((await decide(i, 'glab mr update 23 --ready')).code === 2, 'the number recorded for this branch: gated');
    assert((await decide(i, 'glab mr update 24 --ready')).code === 0, 'another number: open');
    r = await decide(i, 'gh pr create -H feat/none');
    assert(r.code === 2 && r.lines.some(l => l.startsWith('S0 packet: branch feat/none has no packet')), 'a named branch without a packet: S0 blocks');

    const other = readPacket(i.dir); const own = other.branch; other.branch = 'feat/elsewhere'; writePacket(i.dir, other);
    r = await decide(i, 'gh pr create -H feat/elsewhere');
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0] === 'info: feat/elsewhere is not checked out here; the gate judges only the current branch', 'MED-2: a named branch with a packet that is not the checked-out one: open with one info line', `${r.code} ${r.lines.join('\n')}`);
    other.branch = own; writePacket(i.dir, other);

    r = await decide(i, 'KG_PR_GATE_SKIP="hook misread" glab mr create --fill');
    const b = readPacket(i.dir).gate_bypass.at(-1);
    const act = readFileSync(join(i.kgDir, 'activity.log'), 'utf-8');
    assert(r.code === 0 && b?.kind === 'hook' && b.reason === 'hook misread' && b.command.includes('glab mr create --fill') && b.diff_hash.startsWith('sha256:'), 'KG_PR_GATE_SKIP lets it through and records the bypass in packet.json', r.lines.join('\n'));
    assert(act.includes('"event":"pr_gate_bypass"') && act.includes('hook misread'), 'and one pr_gate_bypass line in activity.log');

    const cli = (cmd: string) => spawnSync(TSX, [CLI, 'pr', 'gate', '--hook'], { cwd: i.root, env: i.env, encoding: 'utf-8', input: JSON.stringify({ session_id: 'H1', hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: i.root, tool_input: { command: cmd } }) });
    const c1 = cli('gh pr create');
    assert(c1.status === 2 && /P1 slot 3 TODO\.md/.test(c1.stderr) && c1.stderr.includes('kg-pr-gate: blocked'), 'kg pr gate --hook: exit 2, the lines on stderr', c1.stdout + c1.stderr);
    assert(cli('git status').status === 0, 'kg pr gate --hook: no judged command, exit 0');
  } finally { i.cleanup(); }

  const hb = await makeGoodPacket();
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

  const k = await makeGoodPacket();
  try {
    gitc(k.root, 'push', '-q', '-u', 'origin', k.branch);
    const p = readPacket(k.dir); p.template.roles_hash = 'sha256:' + '0'.repeat(64); writePacket(k.dir, p);
    assert((await decide(k, 'gh pr create')).code === 2, 'K2 (other roles): block');
    writeFileSync(join(k.dir, 'packet.json'), '{ broken');
    assert((await decide(k, 'gh pr create')).code === 2, 'an unparsable packet.json: block');
  } finally { k.cleanup(); }
  const t = await makeGoodPacket();
  try {
    gitc(t.root, 'push', '-q', '-u', 'origin', t.branch);
    cpSync(shippedTemplatesDir(), join(t.kgDir, 'pr-templates'), { recursive: true }); // untracked: K1
    const r = await decide(t, 'gh pr create');
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].includes('K1'), "K1 (the team's set is unusable): open with a note", r.lines.join('\n'));
  } finally { t.cleanup(); }

  const n = await makeGoodPacket();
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

  const a = await makeGoodPacket();
  try {
    gitc(a.root, 'push', '-q', '-u', 'origin', a.branch);
    dropPr(a, 'remove');
    let r = await decide(a, 'git push');
    assert(r.code === 0 && r.lines.length === 0, 'H1: no pr section and no kg-work record: silent, as before');
    dropPr(a, 'remove'); 
    require(a);
    r = await decide(a, 'gh pr create');
    assert(r.code === 2 && r.lines.length === 1 && r.lines[0] === 'PR flow missing: run kg init', 'no pr section + kg-work recorded: blocks with the one line', r.lines.join('\n'));
    r = await decide(a, 'git push');
    assert(r.code === 2 && r.lines[0] === 'PR flow missing: run kg init', 'a push is blocked the same way');
    assert((await decide(a, 'git status')).code === 0, 'a command that is not an open, ready or push still passes');
    for (const c of ['git -C ../other push', 'cd /tmp && git push', 'gh pr create --repo other/x', 'gh pr create -d', 'git push -o merge_request.create -o merge_request.draft']) {
      r = await decide(a, c);
      assert(r.code === 0 && !r.lines.includes('PR flow missing: run kg init'), `M2: ${c} stays open when the flow is missing`, r.lines.join('\n'));
    }
  } finally { a.cleanup(); }

  const d = await makeGoodPacket();
  try {
    gitc(d.root, 'push', '-q', '-u', 'origin', d.branch);
    dropPr(d, 'remove');
    const sp = join(d.kgDir, 'settings.json'); const s = JSON.parse(readFileSync(sp, 'utf-8')); s.pr = { enabled: false }; writeFileSync(sp, JSON.stringify(s));
    let r = await decide(d, 'gh pr create');
    assert(r.code === 0 && r.lines.length === 0, 'H1: enabled:false without a kg-work record: silent');
    require(d);
    r = await decide(d, 'gh pr create');
    assert(r.code === 2 && r.lines[0] === 'PR flow missing: run kg init', 'enabled:false counts as missing: blocks when flow is required', r.lines.join('\n'));
  } finally { d.cleanup(); }

  const n = await makeGoodPacket();
  try {
    gitc(n.root, 'push', '-q', '-u', 'origin', n.branch);
    sub(n, 'feat/nopkt', 'main', 'lib/new.dart', 'void a() {}\n');
    let r = await decide(n, 'git push origin feat/nopkt');
    assert(r.code === 0 && r.lines.length === 0, 'H1: S6 is off without a kg-work record (a code push with no packet passes)', r.lines.join('\n'));
    require(n);
    r = await decide(n, 'git push origin feat/nopkt');
    assert(r.code === 2 && r.lines.length === 1 && r.lines[0] === 'S6 push: feat/nopkt has no packet and sends 1 commit(s) not on origin/main | fix: open its packet (kg pr new <slug> --bead <ref>)', 'S6: a no-packet branch with a code commit is blocked', r.lines.join('\n'));

    sub(n, 'feat/syncy', 'main', '.knowledge-graph/sync/chunks/x.json', '{}\n');
    r = await decide(n, 'git push origin feat/syncy');
    assert(r.code === 0 && r.lines.length === 0, 'H2: a branch whose only commit touches .knowledge-graph/sync passes', r.lines.join('\n'));
    gitc(n.root, 'checkout', '-q', 'main');
    mkdirSync(join(n.root, '.knowledge-graph', 'sync', 'chunks'), { recursive: true });
    writeFileSync(join(n.root, '.knowledge-graph', 'sync', 'chunks', 'y.json'), '{}\n'); only(n, '.knowledge-graph/sync/chunks/y.json', 'sync');
    r = await decide(n, 'git push origin main');
    assert(r.code === 0 && r.lines.length === 0, 'H2: a KG sync commit pushed on main passes', r.lines.join('\n'));
    writeFileSync(join(n.root, 'lib', 'direct.dart'), 'void d() {}\n'); only(n, 'lib/direct.dart', 'direct');
    r = await decide(n, 'git push origin main');
    assert(r.code === 2 && r.lines[0].startsWith('S6 push: main has no packet and sends 1 commit(s)'), 'a direct push of a code commit to the target branch is blocked', r.lines.join('\n'));
    gitc(n.root, 'reset', '-q', '--hard', 'origin/main');
    sub(n, 'feat/mirroronly', 'main', '.knowledge-graph/packets/some-packet/TODO.md', '# Tasks\n');
    r = await decide(n, 'git push origin feat/mirroronly');
    assert(r.code === 0 && r.lines.length === 0, 'U5b: a branch whose only commit touches .knowledge-graph/packets (a mirror) passes S6', r.lines.join('\n'));
    gitc(n.root, 'checkout', '-q', 'main');

    gitc(n.root, 'tag', 'v1');
    r = await decide(n, 'git push origin refs/tags/v1');
    assert(r.code === 0 && r.lines.length === 0, 'a tag push passes', r.lines.join('\n'));
    r = await decide(n, 'git push origin :feat/nopkt');
    assert(r.code === 0 && r.lines.every(l => !l.startsWith('S6')), 'a deletion passes');

    // H3: the packet exists only in the tracked folder
    gitc(n.root, 'checkout', '-q', 'feat/nopkt');
    const pj = readPacket(n.dir); pj.branch = 'feat/nopkt';
    const mirror = join(n.kgDir, 'packets', 'mirrored');
    mkdirSync(join(mirror, 'ci'), { recursive: true });
    writeFileSync(join(mirror, 'ci', 'packet.json'), JSON.stringify(pj));
    r = await decide(n, 'git push origin feat/nopkt');
    assert(r.code === 2, 'H3: an UNTRACKED packet file does not count (forged or ignored files)', r.lines.join('\n'));
    gitc(n.root, 'add', '-f', '.knowledge-graph/packets');
    r = await decide(n, 'git push origin feat/nopkt');
    assert(r.code === 0 && r.lines.length === 0, 'H3: a tracked <base>/<id>/ci/packet.json lets the push pass', r.lines.join('\n'));
    gitc(n.root, 'rm', '-q', '-rf', '--cached', '.knowledge-graph/packets'); rmSync(join(mirror, 'ci'), { recursive: true });
    writeFileSync(join(mirror, 'packet.json'), JSON.stringify(pj)); gitc(n.root, 'add', '-f', '.knowledge-graph/packets');
    r = await decide(n, 'git push origin feat/nopkt');
    assert(r.code === 0 && r.lines.length === 0, 'H3: a tracked <base>/<id>/packet.json (the mirror) lets the push pass too', r.lines.join('\n'));
    pj.branch = 'feat/other'; writeFileSync(join(mirror, 'packet.json'), JSON.stringify(pj)); gitc(n.root, 'add', '-f', '.knowledge-graph/packets');
    r = await decide(n, 'git push origin feat/nopkt');
    assert(r.code === 2, 'H3: a tracked packet of another branch does not help', r.lines.join('\n'));
    gitc(n.root, 'rm', '-q', '-rf', '--cached', '.knowledge-graph/packets'); rmSync(mirror, { recursive: true });

    // refspec forms (review M3 and test gaps)
    gitc(n.root, 'tag', 'v2');
    for (const c of ['git push origin v2', 'git push origin tag v2', 'git push origin refs/tags/v2']) {
      r = await decide(n, c);
      assert(r.code === 0 && r.lines.length === 0, `M3: ${c} passes (a tag, not a branch)`, r.lines.join('\n'));
    }
    const S6 = (l: string) => l.startsWith('S6 push: ');
    for (const c of ['git push origin feat/nopkt', 'git push -u origin feat/nopkt', 'git push origin +feat/nopkt', 'git push origin refs/heads/feat/nopkt', 'git push origin HEAD', 'git push origin HEAD:refs/heads/xx', 'git push origin feat/nopkt:renamed', 'git push']) {
      r = await decide(n, c);
      assert(r.code === 2 && r.lines.some(S6), `S6 blocks: ${c}`, r.lines.join('\n'));
    }
    r = await decide(n, 'git push origin feat/nopkt:renamed');
    assert(r.lines.some(l => l.startsWith('S6 push: renamed has no packet')), 'a:b names the destination branch in the line', r.lines.join('\n'));
    r = await decide(n, 'git push --all');
    assert(r.code === 2 && r.lines.some(l => l.includes('--all') && l.includes('push the branch by name')), 'M4: --all is blocked with a fix line when the flow is required', r.lines.join('\n'));
    r = await decide(n, 'git push --mirror');
    assert(r.code === 2 && r.lines.some(l => l.includes('--mirror')), 'M4: --mirror is blocked', r.lines.join('\n'));
    r = await decide(n, 'git push origin --delete feat/nopkt');
    assert(r.code === 0 && !r.lines.some(S6), '--delete passes', r.lines.join('\n'));
    r = await decide(n, 'git push --tags');
    assert(r.code === 0 && !r.lines.some(S6), '--tags passes', r.lines.join('\n'));
    // M4: drafts do not skip S6 when they push
    for (const c of ['git push -o merge_request.create -o merge_request.draft origin feat/nopkt', 'glab mr create --draft --push']) {
      r = await decide(n, c);
      assert(r.code === 2 && r.lines.some(S6), `M4: ${c} is judged by S6`, r.lines.join('\n'));
    }
    assert((await decide(n, 'gh pr create -d')).code === 0, 'a draft open that does not push stays ungated');
    // LOW: packet lookup by the src branch too
    const pk = readPacket(n.dir); const own = pk.branch; pk.branch = 'feat/nopkt'; writePacket(n.dir, pk);
    r = await decide(n, 'git push origin feat/nopkt:renamed');
    assert(!r.lines.some(S6), 'LOW: a packet of the src branch lets a:b pass S6', r.lines.join('\n'));
    pk.branch = own; writePacket(n.dir, pk);
    // detached HEAD
    gitc(n.root, 'checkout', '-q', '--detach');
    r = await decide(n, 'git push origin HEAD');
    assert(r.code === 0 && !r.lines.some(S6), 'detached HEAD: nothing to judge, passes', r.lines.join('\n'));
    r = await decide(n, 'git push origin feat/nopkt:xx');
    assert(r.code === 2 && r.lines.some(S6), 'detached HEAD with a named branch is still judged');
    gitc(n.root, 'checkout', '-q', 'feat/nopkt');
    // a git error fails open
    r = await decide(n, 'git push origin nosuchbranch');
    assert(r.code === 0 && r.lines.some(l => l.startsWith('kg-pr-gate: not gated: S6')), 'a ref git cannot read fails open with a not gated line', r.lines.join('\n'));
    // a merge commit adds no commit of its own
    gitc(n.root, 'checkout', '-q', '-b', 'feat/merged', 'main');
    gitc(n.root, 'merge', '-q', '--no-ff', '-m', 'merge sync', 'feat/syncy');
    r = await decide(n, 'git push origin feat/merged');
    assert(r.code === 0 && r.lines.length === 0, 'a merge of a KG-data-only branch passes (merge commit not counted)', r.lines.join('\n'));
    gitc(n.root, 'checkout', '-q', 'feat/nopkt');

    // a missing remote ref is "not gated", never a block
    gitc(n.root, 'update-ref', '-d', 'refs/remotes/origin/main');
    r = await decide(n, 'git push origin feat/nopkt');
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].startsWith('kg-pr-gate: not gated: S6: origin/main is not fetched here'), 'H2: a missing remote ref gives a "not gated" line', r.lines.join('\n'));
    // a branch with a packet is unchanged by S6
    gitc(n.root, 'checkout', '-q', n.branch);
    r = await decide(n, 'git push');
    assert(r.code === 0 && r.lines.length === 0, 'a branch with its packet is not touched by S6', r.lines.join('\n'));
  } finally { n.cleanup(); }
}

await partC();
await partD();
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
