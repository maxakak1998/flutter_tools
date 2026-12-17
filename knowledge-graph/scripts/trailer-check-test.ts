#!/usr/bin/env npx tsx
/**
 * Epic knowle-jlzmnf7: a commit whose Refs: line git does not read as a trailer is caught right after `git commit`.
 * `kg goal post-shell` (PostToolUse on Bash) judges every unpushed change commit with one shared `refsCase`
 * (src/pr/trailer-check.ts), the same one lint B5 uses. Built CLI over scratch repositories (a good packet copy: branch
 * feat/bulk-export, a bare origin, one unpushed right commit), plus the refsCase table, the skill text and B5 agreement.
 * Usage: npx tsx scripts/trailer-check-test.ts  (needs npm run build)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeGoodPacketCopy, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll, gitc, GIT_ENV } from './fixtures/pr-git.js';
import { writeExe } from './fixtures/exe.js';
import { assert, lint, reprove, finish } from './fixtures/pr-lint-helpers.js';

const CLI = new URL('../dist/cli.js', import.meta.url).pathname;
const CO = 'Co-Authored-By: Claude <noreply@anthropic.com>';
let seq = 0;

/** The hook's `Check` lines about commits, from one run of `kg goal post-shell`. */
function post(g: GoodPacket, command: string, cwd = g.root, env: NodeJS.ProcessEnv = {}): { status: number | null; lines: string[]; text: string } {
  const r = spawnSync(process.execPath, [CLI, 'goal', 'post-shell'], {
    cwd, encoding: 'utf-8',
    env: { ...process.env, HOME: g.home, KG_SESSIONS_DIR: join(g.repo.tmp, 'sessions'), TMPDIR: g.repo.tmp, CLAUDE_PROJECT_DIR: g.root, OLLAMA_URL: 'http://127.0.0.1:9', KG_PUSH_NO_DEADLINE: '1', ...env },
    input: JSON.stringify({ session_id: 'TC1', cwd, tool_name: 'Bash', tool_input: { command } }),
  });
  let text = '';
  try { text = JSON.parse((r.stdout ?? '').trim().split('\n').pop() ?? '').hookSpecificOutput.additionalContext; } catch { /* empty */ }
  const lines = text.split('\n').filter(l => /commit [0-9a-f]{7,}:|and \d+ more/.test(l));
  return { status: r.status, lines, text };
}
/** A commit of one new code file with `message`; returns the short hash. */
function commit(dir: string, message: string, file = `lib/f${++seq}.dart`): string {
  writeFileSync(join(dir, file), `void f${seq}() {}\n`);
  commitAll(dir, message);
  return gitc(dir, 'rev-parse', '--short', 'HEAD');
}
const wrongMsg = (s: string) => `${s}\n\nWhy: no trailer here`;

async function main(): Promise<void> {
  console.error('\n📋 refsCase table');
  try {
    const { refsCase } = await import('../src/pr/trailer-check.js');
    const ref = 'upcozm-x1';
    const cases: Array<[string, string, string, string]> = [
      ['credited trailer', `s\n\nRefs: ${ref}\n${CO}`, ref, 'ok'],
      ['step ref', `s\n\nRefs: ${ref}/p/T-1.1\n${CO}`, ref, 'ok'],
      ['no Refs line', `s\n\nWhy: x`, '', 'missing'],
      ['another bead', `s\n\nRefs: upcozm-other`, 'upcozm-other', 'missing'],
      ['gym-trainer message', `s\n\nRefs: ${ref}\n\n${CO}`, '', 'not-last'],
      ['subject then Refs then blank', `s\nRefs: ${ref}\n\n${CO}`, '', 'not-last'],
      ['text above in the last paragraph', `s\n\nsome prose without a colon\nRefs: ${ref}`, '', 'shares:text-above'],
      ['text below in the last paragraph', `s\n\nRefs: ${ref}\nsee notes`, '', 'shares:text-below'],
      ['only line', `Refs: ${ref}`, '', 'shares:subject'],
    ];
    for (const [name, body, trailer, want] of cases) {
      const k = refsCase(body, trailer, ref);
      const got = k.kind === 'shares' ? `shares:${k.sub}` : k.kind;
      assert(got === want, `refsCase: ${name} -> ${want}`, got);
    }
  } catch (e) { assert(false, 'src/pr/trailer-check.ts exports refsCase', (e as Error).message.split('\n')[0]); }

  console.error('\n📋 E-1: the gym-trainer message is case b; a right commit is silent');
  {
    const g = await makeGoodPacketCopy({ prefix: 'kg-tc-e1-' });
    try {
      const sha = commit(g.root, `subject\n\nRefs: ${g.beadRef}\n\n${CO}`);
      const r = post(g, 'git commit -m x');
      assert(r.status === 0 && r.lines.length === 1 && r.lines[0].includes(sha) && r.lines[0].includes('not in the last paragraph') && r.lines[0].includes('directly above Co-Authored-By:'), 'hook: case b with the move fix', r.text);
      await reprove(g);
      const b5 = (await lint(g)).violations.filter(v => v.rule === 'B5');
      assert(b5.length === 1 && b5[0].reason.includes('not in the last paragraph') && (b5[0].fix ?? '').includes('Co-Authored-By') && !(b5[0].fix ?? '').includes('blank line before'), 'B5: the same case b (before: the blank-line fix)', JSON.stringify(b5));
      commit(g.root, `subject\nRefs: ${g.beadRef}\n\n${CO}`);
      assert(post(g, 'git commit -m x').lines.some(l => l.includes('not in the last paragraph')), 'subject, Refs on the next line, blank, Co-Authored-By: is case b, not c');
    } finally { g.cleanup(); }
    const ok = await makeGoodPacketCopy({ prefix: 'kg-tc-ok-' });
    try {
      commit(ok.root, `right\n\nRefs: ${ok.beadRef}\n${CO}`);
      commit(ok.root, `step\n\nRefs: ${ok.beadRef}/trailer-check/T-1.1\n${CO}`);
      const r = post(ok, 'git commit -m x');
      assert(r.status === 0 && r.text === '', 'a correct trailer and a step ref: silent', r.text);
    } finally { ok.cleanup(); }
  }

  console.error('\n📋 E-2: one line per wrong commit, at most 3, then "and N more"');
  {
    const g = await makeGoodPacketCopy({ prefix: 'kg-tc-e2-' });
    try {
      commit(g.root, wrongMsg('a')); commit(g.root, wrongMsg('b'));
      let r = post(g, 'git commit -m a && git commit -m b');
      assert(r.lines.length === 2 && !r.text.includes('more'), 'two wrong commits: two lines', r.text);
      commit(g.root, wrongMsg('c')); commit(g.root, wrongMsg('d')); commit(g.root, wrongMsg('e'));
      r = post(g, 'git commit -m e');
      assert(r.lines.length === 4 && r.lines.filter(l => l.includes('commit ')).length === 3 && r.lines[3].includes('and 2 more: kg change lint'), 'five wrong commits: 3 lines and "and 2 more: kg change lint"', r.text);
      assert((r.text.match(/<kg hook="shell">/g) ?? []).length === 1, 'one <kg hook="shell"> block', r.text);
    } finally { g.cleanup(); }
  }

  console.error('\n📋 E-3: silent cases, each with its twin that prints a line');
  type Scn = { command?: string; cwd?: string };
  const rows: Array<{ name: string; setup: (g: GoodPacket, silent: boolean) => Scn | Promise<Scn> }> = [
    { name: 'detached HEAD', setup: (g, s) => { commit(g.root, wrongMsg('w')); if (s) gitc(g.root, 'checkout', '-q', '--detach'); return {}; } },
    { name: 'no packet for the branch', setup: (g, s) => { commit(g.root, wrongMsg('w')); if (s) gitc(g.root, 'checkout', '-q', '-b', 'feat/other'); return {}; } },
    { name: 'a commit folder in another repository', setup: (g, s) => {
      commit(g.root, wrongMsg('w'));
      const other = join(g.repo.tmp, 'other');
      mkdirSync(other);
      gitc(other, 'init', '-q'); gitc(other, 'checkout', '-q', '-b', g.branch);
      commit(other, wrongMsg('o'), 'o.txt');
      return { command: `cd ${s ? other : g.root} && git commit -m x` };
    } },
    { name: 'a merge commit', setup: (g, s) => {
      commit(g.root, `side\n\nRefs: ${g.beadRef}\n${CO}`);
      if (s) {
        gitc(g.root, 'checkout', '-q', '-b', 'side', 'HEAD~1'); commit(g.root, `s2\n\nRefs: ${g.beadRef}\n${CO}`);
        gitc(g.root, 'checkout', '-q', g.branch); gitc(g.root, 'merge', '--no-ff', '-q', 'side', '-m', 'merge side');
      } else commit(g.root, wrongMsg('w'));
      return {};
    } },
    { name: 'a KG-data-only commit', setup: (g, s) => {
      if (s) { mkdirSync(join(g.root, '.knowledge-graph', 'sync'), { recursive: true }); writeFileSync(join(g.root, '.knowledge-graph', 'sync', 'x.json'), '{}\n'); commitAll(g.root, 'kg data'); }
      else commit(g.root, wrongMsg('w'));
      return {};
    } },
    { name: 'a wrong commit already pushed', setup: (g, s) => { commit(g.root, wrongMsg('w')); if (s) gitc(g.root, 'push', '-q', 'origin', g.branch); return {}; } },
    { name: 'a command with no git commit', setup: (g, s) => { commit(g.root, wrongMsg('w')); return { command: s ? 'ls' : 'git commit -m x' }; } },
  ];
  for (const row of rows) {
    for (const silent of [true, false]) {
      const g = await makeGoodPacketCopy({ prefix: 'kg-tc-e3-' });
      try {
        const sc = await row.setup(g, silent);
        const r = post(g, sc.command ?? 'git commit -m x', sc.cwd);
        assert(r.status === 0 && (silent ? r.lines.length === 0 : r.lines.length >= 1), `${row.name}: ${silent ? 'silent' : 'twin prints a line'}`, r.text);
      } finally { g.cleanup(); }
    }
  }
  for (const off of [true, false]) {
    const g = await makeGoodPacketCopy({ prefix: 'kg-tc-e3s-', shared: off ? { code_validator: { required: false }, gate: { accepted_status: ['pass'], require_bead_ref: false } } : undefined });
    try {
      commit(g.root, wrongMsg('w'));
      const r = post(g, 'git commit -m x');
      assert(r.status === 0 && (off ? r.lines.length === 0 : r.lines.length === 1), `pr.gate.require_bead_ref ${off ? 'false: silent' : 'on: twin prints a line'}`, r.text);
    } finally { g.cleanup(); }
  }

  console.error('\n📋 E-7: a linked worktree; a last paragraph git credits');
  {
    const g = await makeGoodPacketCopy({ prefix: 'kg-tc-e7-' });
    try {
      gitc(g.root, 'checkout', '-q', '-b', 'holder');
      const wt = join(g.repo.tmp, 'wt');
      gitc(g.root, 'worktree', 'add', '-q', wt, g.branch);
      const sha = commit(wt, wrongMsg('w'));
      const r = post(g, 'git commit -m x', wt);
      assert(r.lines.length === 1 && r.lines[0].includes(sha), 'a wrong commit made in a linked worktree gets its line', r.text);
      const g2 = await makeGoodPacketCopy({ prefix: 'kg-tc-e7b-' });
      try {
        commit(g2.root, `credited\n\nRefs: ${g2.beadRef}\nSigned-off-by: x <x@y.z>\nplain line`);
        const parsed = spawnSync('git', ['log', '-1', '--format=%(trailers:key=Refs,valueonly)'], { cwd: g2.root, encoding: 'utf-8' }).stdout.trim();
        await reprove(g2);
        assert(parsed === g2.beadRef && post(g2, 'git commit -m x').lines.length === 0 && !(await lint(g2)).violations.some(v => v.rule === 'B5'), 'a last paragraph git credits: no line from the hook or B5', parsed);
      } finally { g2.cleanup(); }
    } finally { g.cleanup(); }
  }

  console.error('\n📋 E-4: a failing git prints nothing and exits 0');
  {
    const g = await makeGoodPacketCopy({ prefix: 'kg-tc-e4-' });
    try {
      commit(g.root, wrongMsg('w'));
      const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
      const allFail = join(g.repo.tmp, 'fail-all');
      writeExe(join(allFail, 'git'), '#!/bin/sh\nexit 1\n');
      const logFail = join(g.repo.tmp, 'fail-log');
      writeExe(join(logFail, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = log ] && exit 1; done\nexec "${realGit}" "$@"\n`);
      for (const [name, bin] of [['every call', allFail], ['only log', logFail]] as const) {
        const r = post(g, 'git commit -m x', g.root, { PATH: `${bin}:${process.env.PATH}` });
        assert(r.status === 0 && r.lines.length === 0, `git exits 1 for ${name}: no trailer line, exit 0`, r.text);
      }
    } finally { g.cleanup(); }
  }

  console.error('\n📋 E-5: wording per case and per position');
  {
    const g = await makeGoodPacketCopy({ prefix: 'kg-tc-e5-' });
    try {
      const b = commit(g.root, `subject\n\nRefs: ${g.beadRef}\n\nplain text`);
      let r = post(g, 'git commit -m x');
      assert(r.lines.length === 1 && r.lines[0].includes('move it to the end of the message as its own last paragraph') && !r.lines[0].includes('Co-Authored-By'), 'case b without Co-Authored-By: end of message', r.text);
      commit(g.root, wrongMsg('older-a')); // the earlier wrong ones are now older than HEAD
      commit(g.root, `subject\n\nsome prose without a colon\nRefs: ${g.beadRef}`);
      commit(g.root, `subject\n\nRefs: ${g.beadRef}\nsee notes`);
      commit(g.root, `Refs: ${g.beadRef}`);
      commit(g.root, `right\n\nRefs: ${g.beadRef}\n${CO}`);
      // the hook shows the newest 3 of the wrong ones; read all of them through five more lines by lint-free direct runs
      r = post(g, 'git commit -m x');
      assert(r.lines.length === 4 && r.lines[3].includes('and 2 more'), 'wrong commits older than a right one are still judged', r.text);
      const text = r.lines.join('\n');
      assert(!/git commit --amend(?! --no-edit --trailer| -F)/.test(text) && !/git rebase -i(?!.*GIT_SEQUENCE_EDITOR)/.test(text.replace(/GIT_SEQUENCE_EDITOR="[^"]*" git rebase -i/g, 'X')) , 'no fix line holds a bare amend or a bare rebase -i', text);
      assert(r.lines.slice(0, 3).every(l => l.includes('GIT_SEQUENCE_EDITOR=') && l.includes('git rebase --continue')), 'a wrong commit that is not HEAD gets the editor-free rebase form', text);
      assert(b.length > 0, 'the case b commit exists');
    } finally { g.cleanup(); }
    const sub = await makeGoodPacketCopy({ prefix: 'kg-tc-e5c-' });
    try {
      commit(sub.root, `subject\n\nRefs: ${sub.beadRef}\nsee notes`);
      assert(post(sub, 'git commit -m x').lines[0]?.includes('move the text below it above it'), 'case c text-below: move the text above', post(sub, 'git commit -m x').text);
      commit(sub.root, `Refs: ${sub.beadRef}`);
      assert(post(sub, 'git commit -m x').lines[0]?.includes('add a subject line, then a blank line'), 'case c subject: add a subject line', post(sub, 'git commit -m x').text);
      commit(sub.root, `subject\n\nsome prose without a colon\nRefs: ${sub.beadRef}`);
      assert(post(sub, 'git commit -m x').lines[0]?.includes('put a blank line before it'), 'case c text-above: blank line', post(sub, 'git commit -m x').text);
    } finally { sub.cleanup(); }
  }

  console.error('\n📋 E-8: the printed fix works');
  {
    const g = await makeGoodPacketCopy({ prefix: 'kg-tc-e8-' });
    try {
      const wrong = commit(g.root, wrongMsg('wrong'));
      const newer = commit(g.root, `newer\n\nRefs: ${g.beadRef}\n${CO}`);
      const newerMsg = gitc(g.root, 'log', '-1', '--format=%B');
      const line = post(g, 'git commit -m x').lines.find(l => l.includes(wrong)) ?? '';
      const fix = line.split('| fix: ')[1] ?? '';
      const sh = spawnSync('bash', ['-c', fix], { cwd: g.root, env: { ...process.env, ...GIT_ENV, GIT_EDITOR: 'false' }, encoding: 'utf-8' });
      const parsed = gitc(g.root, 'log', '--format=%(trailers:key=Refs,valueonly)', '--grep=wrong', '-1');
      assert(fix.length > 0 && sh.status === 0 && parsed === g.beadRef && gitc(g.root, 'log', '-1', '--format=%B') === newerMsg && newer.length > 0, 'case a on an older commit: the printed commands credit Refs and leave the newer message', JSON.stringify({ fix, err: sh.stderr, parsed }));
    } finally { g.cleanup(); }
    const h = await makeGoodPacketCopy({ prefix: 'kg-tc-e8b-' });
    try {
      commit(h.root, `subject\n\nRefs: ${h.beadRef}\n\n${CO}`);
      const line = post(h, 'git commit -m x').lines[0] ?? '';
      const cmd = /\((git commit --amend -F <file>)\)/.exec(line)?.[1] ?? '';
      const file = join(h.repo.tmp, 'msg.txt');
      writeFileSync(file, `subject\n\nRefs: ${h.beadRef}\n${CO}\n`);
      const sh = spawnSync('bash', ['-c', cmd.replace('<file>', file)], { cwd: h.root, env: { ...process.env, ...GIT_ENV, GIT_EDITOR: 'false' }, encoding: 'utf-8' });
      const parsed = gitc(h.root, 'log', '-1', '--format=%(trailers:key=Refs,valueonly)');
      assert(cmd !== '' && sh.status === 0 && parsed === h.beadRef && post(h, 'git commit -m x').lines.length === 0, 'case b on HEAD: the amend with the moved line is credited and the hook goes silent', JSON.stringify({ line, err: sh.stderr, parsed }));
    } finally { h.cleanup(); }
  }

  console.error('\n📋 R-3: B5 and the hook name the same case');
  {
    const msgs: Array<[string, (ref: string) => string, string, string]> = [
      ['missing', () => wrongMsg('m'), 'no Refs: trailer names', 'no Refs: trailer names'],
      ['not last', r => `n\n\nRefs: ${r}\n\n${CO}`, 'not in the last paragraph', 'not in the last paragraph'],
      ['shares', r => `s\n\nsome prose without a colon\nRefs: ${r}`, 'does not read it as a trailer', 'shares its paragraph'],
    ];
    for (const [name, make, b5Word, hookWord] of msgs) {
      const g = await makeGoodPacketCopy({ prefix: 'kg-tc-ag-' });
      try {
        commit(g.root, make(g.beadRef));
        await reprove(g);
        const b5 = (await lint(g)).violations.filter(v => v.rule === 'B5');
        const r = post(g, 'git commit -m x');
        assert(b5.length === 1 && b5[0].reason.includes(b5Word) && r.lines.length === 1 && r.lines[0].includes(hookWord), `${name}: B5 and the hook agree`, JSON.stringify([b5.map(v => v.reason), r.lines]));
      } finally { g.cleanup(); }
    }
  }

  console.error('\n📋 E-6: the skills show the trailer paragraph as one block');
  for (const f of ['kg-work', 'kg-beads']) {
    const path = new URL(`../skills/${f}/SKILL.md`, import.meta.url).pathname;
    const text = existsSync(path) ? readFileSync(path, 'utf-8') : '';
    assert(/^Refs: .*\nCo-Authored-By:/m.test(text) && !/^Refs: .*\n[ \t]*\n[ \t]*Co-Authored-By:/m.test(text), `skills/${f}/SKILL.md: Refs: directly above Co-Authored-By:, no blank line`);
  }
  finish();
}
main().catch(e => { console.error(e); process.exit(1); });
