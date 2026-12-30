#!/usr/bin/env npx tsx
/**
 * What kg calls checked has been checked (packet unchecked-merge-and-proof).
 *   merge:    a merge sent through `glab api` / `gh api` is judged like the merge command (R-1 to R-4).
 *   account:  ACCOUNT.md edited after the last export stops open, ready and merge (R-5 to R-7).
 *   result:   a CI answer without a commit proves nothing (R-8).
 *   question: a CI question kept as an old-code proof proves nothing (R-9).
 *   docs:     the limits table and the docs name the new behaviour (R-10).
 * Usage: npx tsx scripts/unchecked-merge-test.ts [merge|account|result|question|docs]...   (no name: all five). Needs `npm run build`.
 */
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { makeGoodPacketCopy, type GoodOptions, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { writeExe } from './fixtures/exe.js';
import { analyzeCommand } from '../src/pr/hook-commands.js';
import { hookDecision } from '../src/pr/gate.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { loadLedger, proofState, type RunRecord } from '../src/pr/evidence.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const decide = (g: GoodPacket, command: string, cwd = g.root) =>
  hookDecision({ command, cwd, sessionId: '' }, { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
const text = (r: { out: string; errOut: string }) => `${r.out}\n${r.errOut}`;

/** A complete, pushed packet whose change has `url`; the remote carries that repository's name, pushes still go to the local copy. */
async function changePacket(url: string, opts: GoodOptions = {}): Promise<GoodPacket> {
  const g = await makeGoodPacketCopy(opts);
  gitc(g.root, 'push', '-q', '-u', 'origin', g.branch);
  gitc(g.root, 'remote', 'set-url', 'origin', url.replace(/(\/-)?\/(pull|merge_requests)\/\d+$/, '.git'));
  gitc(g.root, 'config', 'remote.origin.pushurl', g.repo.origin);
  const p = readPacket(g.dir);
  p.change = { url, opened_at: '2026-12-30T00:00:00Z' };
  writePacket(g.dir, p);
  await g.resync(); // the proof file names the change
  return g;
}
const GL = 'https://gitlab.example/acme/app/-/merge_requests/23';
const GH = 'https://github.com/acme/app/pull/23';
const breakPacket = (g: GoodPacket) => writeFileSync(join(g.dir, 'OUTPUT.md'), '');

async function partMerge(): Promise<void> {
  console.error('\n== merge: a merge through a server request ==');
  const first = (c: string) => analyzeCommand(c).actions[0];
  const reads = (c: string, ref: string | null, repo: string | null, branch: string | null = null) => {
    const a = first(c);
    assert(a?.kind === 'merge' && a.changeRef === ref && a.repo === repo && a.branch === branch, `R-1: read as a merge: ${c}`, JSON.stringify(a));
  };
  reads('glab api -X PUT projects/:id/merge_requests/23/merge', '23', null);
  reads('glab api -X PUT "projects/:fullpath/merge_requests/23/merge?squash=true&sha=abc"', '23', null);
  reads('glab api --method=put /projects/acme%2Fapp/merge_requests/23/merge/ -f squash=true', '23', 'acme/app');
  reads('glab api projects/acme%2Fapp/merge_requests/23/merge -XPUT -f merge_when_pipeline_succeeds=true', '23', 'acme/app');
  reads('glab api -X PUT https://gitlab.example/api/v4/projects/acme%2Fapp/merge_requests/23/merge', '23', 'acme/app');
  reads('glab api -R acme/app -X PUT projects/:id/merge_requests/23/merge', '23', 'acme/app');
  reads('glab api -X PUT projects/7/merge_requests/23/merge', '23', '7');
  reads('gh api -X PUT repos/acme/app/pulls/23/merge -f merge_method=squash', '23', 'acme/app');
  reads('gh api --method PUT /repos/{owner}/{repo}/pulls/23/merge', '23', null);
  reads('gh api -X PUT repos/repos/app/pulls/23/merge', '23', 'repos/app');
  reads('gh api -X PUT repos/:owner/:repo/pulls/23/merge', '23', null);
  reads('GH_REPO=acme/app gh api -X PUT repos/{owner}/{repo}/pulls/23/merge', '23', 'acme/app');
  reads('gh api -X PUT https://api.github.com/repos/acme/app/pulls/23/merge', '23', 'acme/app');
  reads('if true; then r=$(glab api -X PUT projects/:id/merge_requests/23/merge | cat); fi', '23', null);
  reads('gh api -X PUT repos/{owner}/{repo}/pulls/$N/merge', null, null, '$N');
  reads('glab api -X PUT "projects/:id/merge_requests/${N:?}/merge?squash=true"', null, null, '${N:?}');
  reads('glab api -X PUT "projects/:id/merge_requests/$(cat /tmp/n)/merge"', null, null, '$(cat /tmp/n)');
  reads('glab api -X PUT projects/:namespace%2F:repo/merge_requests/23/merge', '23', null);
  // an expansion ends where the shell ends it: brackets, quotes, slashes and `?` of its own are part of it
  for (const n of ["$(glab api 'projects/:id/merge_requests?state=opened' | jq 'first(.[]).iid')", "$(grep -c ')' a/b?)", '$(cat $(ls a/(b)))', '$((N/2+(1)))', '${N:-$(cat a/b)}', '${N:-${M#*/}}', '$?', '`cat a/(b)`']) {
    reads(`glab api -X PUT "projects/:id/merge_requests/${n}/merge?squash=true"`, null, null, n);
    reads(`gh api -X PUT "repos/acme/app/pulls/${n}/merge"`, null, 'acme/app', n);
  }
  for (const n of ['$((N+1))', '$((N/2+(1)))', '${N:?}', '${N%/*}', '$(cat a/b c)', '`cat a/b c`']) reads(`glab api -X PUT projects/:id/merge_requests/${n}/merge`, null, null, n);
  reads('glab api -X PUT "projects/:id/merge_requests/$((N + 1))/merge"', null, null, '$((N + 1))');
  const listed = "$(glab api 'projects/1/merge_requests/2/merge?x' | jq '(.a)')";
  reads(`glab api -X PUT "projects/${listed}/merge_requests/23/merge"`, '23', listed);
  for (const [address, project] of [['repos/acme/{repo}', 'acme/{repo}'], ['repos/{owner}/other', '{owner}/other'], ['repos/$R', '$R'], ['repos/$O/$R', '$O/$R']]) reads(`gh api -X PUT ${address}/pulls/23/merge`, '23', project);
  for (const [address, project] of [['projects/acme%2F:repo', 'acme/:repo'], ['projects/:group%2Fapp', ':group/app'], ['projects/$PID', '$PID'], ['projects/${P//\\//%2F}', '${P////%2F}'], ['projects/$(echo acme/app | jq -sRr @uri)', '$(echo acme/app | jq -sRr @uri)'], ['projects/`x y/z`', '`x y/z`']]) reads(`glab api -X PUT "${address}/merge_requests/23/merge"`, '23', project);
  for (const c of [
    'glab api projects/:id/merge_requests/23/merge', // no method: a read
    'glab api projects/:id/merge_requests/23', 'gh api repos/acme/app/pulls/23/merge', // GitHub answers whether it is merged
    'glab api -X PUT projects/:id/merge_requests/23 -f description=x', 'glab api -X PUT projects/:id/merge_requests/23/rebase', 'glab api -X PUT projects/:id/merge_requests/23/notes/4/merge',
    'glab api -X PUT "projects/:id/merge_requests/23?target_branch=release/merge"', 'glab api -X PUT "projects/:id/merge_requests/23?target_branch=$B/merge"', 'gh api -X PUT "repos/acme/app/x?y=/pulls/23/merge"',
    'glab api -X PUT "projects/:id/merge_requests/$(f (a/b))/rebase?x=/merge"', 'glab api -X PUT "projects/:id/merge_requests/$(f (a/b))/notes/4/merge"',
    'glab api -X POST projects/:id/merge_requests/23/cancel_merge_when_pipeline_succeeds',
    'gh api -X PUT repos/acme/app/pulls/23/update-branch', 'gh api -X PUT repos/acme/app/pulls/23/merge --help',
    'gh api -X PUT "$URL/merge"', // E-3: the whole address in a variable
    'glab api -X PUT projects/:id/merge_requests/$((N + 1))/merge', 'gh api -X PUT repos/acme/app/pulls/${N:?set N first}/merge', // E-6: the word ends inside the expansion
    'glab api -X PUT "projects/:id/merge_requests/${N:?"set N first"}/merge"', 'glab api -X PUT projects/:id/merge_requests/$(echo ${x%%(*})/merge',
    'echo glab api -X PUT projects/:id/merge_requests/23/merge',
  ]) assert(analyzeCommand(c).actions.length === 0, `R-4: no action: ${c}`, JSON.stringify(analyzeCommand(c).actions));

  for (const [url, command, requests, other, unknown] of [
    [GL, 'glab mr merge 23', ['glab api -X PUT projects/:fullpath/merge_requests/23/merge', 'glab api -X PUT "projects/acme%2Fapp/merge_requests/23/merge?squash=true"'],
      'glab api -X PUT projects/acme%2Fother/merge_requests/23/merge', 'glab api -X PUT projects/:id/merge_requests/24/merge'],
    [GH, 'gh pr merge 23', ['gh api -X PUT repos/{owner}/{repo}/pulls/23/merge', 'gh api -X PUT repos/acme/app/pulls/23/merge -f merge_method=squash'],
      'gh api -X PUT repos/acme/other/pulls/23/merge', 'gh api -X PUT repos/{owner}/{repo}/pulls/24/merge'],
  ] as const) {
    const g = await changePacket(url);
    try {
      for (const c of [command, ...requests]) { const r = await decide(g, c); assert(r.code === 0 && r.lines.length === 0, `R-2: a change in order goes through with no line: ${c}`, r.lines.join('\n')); }
      const none = await decide(g, unknown);
      assert(none.code === 2 && none.lines.length === 1 && /^change [!#]24: no work packet recorded it /.test(none.lines[0]), `R-2: a change no packet recorded is stopped: ${unknown}`, none.lines.join('\n'));
      const [byCommand, byRequest] = [await decide(g, command.replace('23', '$N')), await decide(g, requests[0].replace('/23/', '/$N/'))];
      assert(byRequest.code === 2 && byRequest.lines.length > 0 && byRequest.lines.join('\n') === byCommand.lines.join('\n'), 'R-2: a variable for the number is stopped as in the merge command', byRequest.lines.join('\n'));
      breakPacket(g);
      const want = await decide(g, command);
      assert(want.code === 2 && want.lines.length > 0, `R-2: the control ${command} is stopped`, want.lines.join('\n'));
      for (const c of requests) { const r = await decide(g, c); assert(r.code === 2 && r.lines.join('\n') === want.lines.join('\n'), `R-2: stopped with the lines of ${command}: ${c}`, r.lines.join('\n')); }
      const skip = await decide(g, `KG_PR_GATE_SKIP='test skip' ${requests[0]}`);
      assert(skip.code === 0 && readPacket(g.dir).gate_bypass.at(-1)?.reason === 'test skip', 'E-2: a skip with a reason passes and is recorded in the packet', skip.lines.join('\n'));
      const o = await decide(g, other);
      assert(o.code === 0 && o.lines.length === 1 && o.lines[0] === "kg-pr-gate: not gated: acme/other is not this repository's origin", `R-3: another project is not judged here: ${other}`, o.lines.join('\n'));
      const unclear = url === GL ? [['7', 'glab api -X PUT projects/7/merge_requests/23/merge'], ['7', 'glab api -X PUT projects/7/merge_requests/$N/merge'], ['7', 'glab mr merge 23 -R 7'], ['acme/:repo', 'glab api -X PUT projects/acme%2F:repo/merge_requests/23/merge'], ['$PID', 'glab api -X PUT projects/$PID/merge_requests/23/merge'], ['${P////%2F}', 'glab api -X PUT "projects/${P//\\//%2F}/merge_requests/23/merge"']]
        : [['acme/{repo}', 'gh api -X PUT repos/acme/{repo}/pulls/23/merge'], ['{owner}/other', 'gh api -X PUT repos/{owner}/other/pulls/23/merge'], ['$R', 'gh api -X PUT repos/$R/pulls/23/merge']];
      for (const [project, c] of unclear) {
        const n = await decide(g, c);
        const form = url === GL ? ':fullpath' : '{owner}/{repo}';
        assert(n.code === 0 && n.lines.length === 1 && n.lines[0] === `kg-pr-gate: not gated: kg cannot tell which project ${project} is | fix: write the project's full name, or in an api address only the placeholder ${form}, then the command is checked`, `R-3: a project kg cannot tell runs with a line that names the checked forms: ${c}`, n.lines.join('\n'));
      }
      // the address of the change names the project, whatever -R or GH_REPO holds
      for (const c of url === GL ? [`glab mr merge ${GL} -R $R`, `glab mr merge ${GL} -R 7`, `glab mr merge ${GL} -R acme/other`, `glab mr update ${GL} --ready -R $R`] : [`GH_REPO=$R gh pr merge ${GH}`, `gh pr merge ${GH} -R $R`, `gh pr merge ${GH} -R acme/other`, `GH_REPO=acme/other gh pr merge ${GH}`, `gh pr ready ${GH} -R $R`]) {
        const a = await decide(g, c);
        assert(a.code === 2 && a.lines.join('\n') === want.lines.join('\n'), `R-2: a full address is judged, whatever stands behind -R: ${c}`, a.lines.join('\n'));
      }
      const far = url.replace('acme/app', 'acme/other');
      for (const name of ['acme/app', 'acme/third', '$R', '7']) {
      const away = await decide(g, url === GL ? `glab mr merge ${far} -R ${name}` : `gh pr merge ${far} -R ${name}`);
      assert(away.code === 0 && away.lines.length === 1 && away.lines[0] === `kg-pr-gate: not gated: ${far} is not this repository's origin`, `R-3: the full address of another project is not judged here, with -R ${name}`, away.lines.join('\n'));
      }
      gitc(g.root, 'remote', 'rename', 'origin', 'elsewhere');
      for (const [project, c] of unclear) {
        const bare = await decide(g, c);
        assert(bare.code === 0 && bare.lines.length === 1 && bare.lines[0].includes(`kg cannot tell which project ${project} is`), `R-3: the same without a pull-request remote: ${c}`, bare.lines.join('\n'));
      }
      // opening a change and marking it ready are judged there as before, also with a project kg cannot tell
      for (const c of url === GL ? [`glab api projects/7/merge_requests -X POST -f title=x -f source_branch=${g.branch}`, `glab mr create --title x -s ${g.branch} -R 7`, `glab mr update ${g.branch} --ready -R $R`] : [`GH_REPO=$R gh api repos/{owner}/{repo}/pulls -f title=x -f head=${g.branch}`, `gh pr create --title x -H ${g.branch} -R $R`, `gh pr ready ${g.branch} -R $R`]) {
        const o = await decide(g, c);
        assert(o.code === 2 && o.lines.length > 0 && !o.lines.join().includes('kg cannot tell'), `R-4: judged as before without a pull-request remote: ${c}`, o.lines.join('\n'));
      }
      gitc(g.root, 'remote', 'rename', 'elsewhere', 'origin');
      for (const c of ['glab api projects/7/merge_requests/110', 'gh api repos/acme/app/pulls/23/merge']) { const r = await decide(g, c); assert(r.code === 0 && r.lines.length === 0, `R-4: a read is silent: ${c}`, r.lines.join('\n')); }
      const cli = g.kg(['change', 'gate', '--hook'], JSON.stringify({ session_id: 'H1', hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: g.root, tool_input: { command: requests[0] } }));
      assert(cli.status === 2 && cli.errOut.includes('kg-pr-gate: blocked'), 'R-2: the hook command stops it with exit 2', text(cli));
    } finally { g.cleanup(); }
  }
}

async function partAccount(): Promise<void> {
  console.error('\n== account: the description is the account as it stands ==');
  const s4 = (ls: string[]) => ls.filter(l => l.startsWith('S4 '));
  const LINE = 'S4 ACCOUNT.md: changed after the last export, so the description of the change is an old one | fix: kg change export --url <address>, run the command it prints, then run this command again';
  const NOTE = 'info: ACCOUNT.md changed after the last export; the next kg change export writes it into the description';
  const HOSTS: { url: string; commands: string[]; drafts: string[] }[] = [
    { url: GH, commands: ['gh pr create --title x', 'gh api repos/{owner}/{repo}/pulls -f title=x -f head=feat/bulk-export', 'gh pr ready 23', 'gh pr merge 23', 'gh api -X PUT repos/acme/app/pulls/23/merge'],
      drafts: ['gh pr create --draft --title x', 'gh api repos/{owner}/{repo}/pulls -f title=x -f head=feat/bulk-export -F draft=true'] },
    { url: GL, commands: ['glab mr create --title x', 'glab api projects/:id/merge_requests -X POST -f title=x -f source_branch=feat/bulk-export', 'glab mr update 23 --ready', 'glab mr merge 23', 'glab api -X PUT projects/:id/merge_requests/23/merge'],
      drafts: ['glab mr create --draft --title x', 'glab api projects/:id/merge_requests -X POST -f "title=Draft: x" -f source_branch=feat/bulk-export'] },
  ];
  const passes = async (g: GoodPacket, commands: string[], name: string) => { for (const c of commands) { const r = await decide(g, c); assert(r.code === 0 && s4(r.lines).length === 0, `${name}: ${c} goes through`, r.lines.join('\n')); } };
  for (const { url, commands, drafts } of HOSTS) {
    const g = await changePacket(url);
    try {
      const acc = join(g.dir, 'ACCOUNT.md');
      const orig = readFileSync(acc, 'utf-8');
      const exported = g.kg(['change', 'export', '--url', url]);
      assert(exported.status === 0, 'the export passes', text(exported));
      await passes(g, commands, 'R-5: right after the export');
      const before = g.kg(['change', 'gate', '--packet', g.id]);
      writeFileSync(acc, orig.replace(/\n$/, ' One more sentence.\n'));
      for (const c of commands) { const r = await decide(g, c); assert(r.code === 2 && r.lines.length === 1 && r.lines[0] === LINE, `R-5: an edited account stops ${c}`, r.lines.join('\n')); }
      for (const c of drafts) { const r = await decide(g, c); assert(r.code === 0, `R-5: a draft still opens: ${c}`, r.lines.join('\n')); }
      const gate = g.kg(['change', 'gate', '--packet', g.id]);
      assert(gate.status === before.status && text(gate).split('\n').filter(l => l === NOTE).length === 1 && !text(before).includes(NOTE), 'R-7: kg change gate keeps its result and prints one note', `${before.status} ${text(before)} / ${gate.status} ${text(gate)}`);
      const again = g.kg(['change', 'export', '--url', url]);
      assert(again.status === 0 && !text(again).includes(NOTE), 'R-5, R-7: the export itself is not stopped and prints no note', text(again));
      await passes(g, commands, 'R-5: after the new export');
      const bodyFile = join(g.dir, 'PR_BODY.md');
      assert(readFileSync(bodyFile, 'utf-8').includes('One more sentence.'), 'R-5: the new description holds the edited account');
      const kept = readFileSync(acc, 'utf-8');
      for (const c of commands) { rmSync(acc, { force: true }); const r = await decide(g, c); assert(r.code === 2 && s4(r.lines).length === 1, `R-5: a deleted account stops ${c}`, r.lines.join('\n')); }
      writeFileSync(acc, kept);
      if (url !== GH) continue; // what counts as an edit does not depend on the server

      const now = readFileSync(acc, 'utf-8');
      const [title, ...rest] = now.split('\n');
      writeFileSync(acc, `\n\n${title}\n\n\n${rest.join('\n')}\n\n`); utimesSync(acc, new Date(), new Date(Date.now() + 60_000));
      await passes(g, commands, 'R-6: blank lines at both ends and a new time stamp');
      writeFileSync(acc, now.replace(/\n/g, '\r\n'));
      await passes(g, commands, 'R-6: other line ends');
      rmSync(bodyFile); mkdirSync(bodyFile); writeFileSync(acc, orig);
      const noBody = g.kg(['change', 'export', '--url', url]);
      const still = await decide(g, 'gh pr ready 23');
      assert(text(noBody).includes('PR/MR body not written') && still.code === 2 && s4(still.lines).length === 1, 'E-1: an export that wrote no description does not count', `${text(noBody)} ${still.lines.join('\n')}`);
      rmSync(bodyFile, { recursive: true });
      const p = readPacket(g.dir); delete p.handed_over.account_hash; writePacket(g.dir, p);
      await passes(g, commands, 'R-6: a packet exported by an older kg');
      writeFileSync(acc, now);
      const d = g.kg(['change', 'export', '--draft', '--url', url]);
      writeFileSync(acc, orig);
      const r = await decide(g, 'gh pr ready 23');
      assert(d.status === 0 && r.code === 2 && s4(r.lines).length === 1, 'R-5: a draft export counts as the last export', r.lines.join('\n'));
    } finally { g.cleanup(); }
  }
  const h = await changePacket(GL);
  try {
    writeFileSync(join(h.dir, 'ACCOUNT.md'), readFileSync(join(h.dir, 'ACCOUNT.md'), 'utf-8').replace(/\n$/, ' Edited.\n'));
    await passes(h, HOSTS[1].commands, 'R-6: a packet that was never exported');
    // the title line is no part of the description, so its edit is none of the account
    h.kg(['change', 'export', '--url', GL]);
    const acc = join(h.dir, 'ACCOUNT.md');
    writeFileSync(acc, readFileSync(acc, 'utf-8').replace(/^(#.*)\n/, '$1 (edited)\n'));
    await passes(h, HOSTS[1].commands, 'R-6: an edit of the title line only');
    // S4 for a change whose address the packet does not hold yet
    const p = readPacket(h.dir); p.change = { url: '', opened_at: '' }; writePacket(h.dir, p);
    writeFileSync(acc, `${readFileSync(acc, 'utf-8')}One more line.\n`);
    const open = await decide(h, 'glab mr create --title x');
    assert(open.code === 2 && s4(open.lines).join() === LINE.replace(' --url <address>', ''), 'R-5: with no recorded address the line names the export without one', open.lines.join('\n'));
  } finally { h.cleanup(); }
  const n = await changePacket(GH, { editTemplates: dir => { const f = join(dir, 'set.json'); const set = JSON.parse(readFileSync(f, 'utf-8')); delete set.account; writeFileSync(f, JSON.stringify(set, null, 2)); rmSync(join(dir, 'ACCOUNT.md')); rmSync(join(dir, 'ACCOUNT.roles.json')); } });
  try {
    const e = n.kg(['change', 'export', '--url', GH]);
    assert(e.status === 0 && readPacket(n.dir).handed_over.at !== '' && readPacket(n.dir).handed_over.account_hash === undefined, 'R-6: a template set without an account: the export records none', text(e));
    await passes(n, HOSTS[0].commands, 'R-6: a template set without an account');
    const p = readPacket(n.dir); p.handed_over.account_hash = 'a'.repeat(64); writePacket(n.dir, p);
    await passes(n, HOSTS[0].commands, 'R-6: a set that dropped its account after an export with one');
  } finally { n.cleanup(); }
  const k = await changePacket(GH, { emptyDiff: true });
  try {
    const f = join(k.kgDir, 'settings.json');
    writeFileSync(f, `${readFileSync(f, 'utf-8')}\n`);
    gitc(k.root, 'add', '-f', '.knowledge-graph/settings.json'); gitc(k.root, 'commit', '-q', '-m', 'settings'); gitc(k.root, 'push', '-q');
    const p = readPacket(k.dir); p.handed_over.account_hash = 'a'.repeat(64); writePacket(k.dir, p);
    await passes(k, HOSTS[0].commands, "R-6: a change that only holds kg's own files is not judged");
  } finally { k.cleanup(); }
}

async function partProof(part: 'result' | 'question'): Promise<void> {
  console.error(part === 'result' ? '\n== result: a build result names its commit ==' : '\n== question: a question about a build is no failed test ==');
  const g = await makeGoodPacketCopy();
  try {
    const bin = join(g.repo.tmp, 'bin');
    mkdirSync(bin, { recursive: true });
    writeExe(join(bin, 'gh'), '#!/bin/sh\nprintf \'%s\\n\' "$GH_ANSWER"\nexit ${GH_EXIT:-0}\n');
    g.env.PATH = `${bin}:${process.env.PATH}`;
    const head = gitc(g.root, 'rev-parse', 'HEAD').trim();
    const record = (answer: string, exit: number, command: string[], more: string[] = []): { r: ReturnType<GoodPacket['kg']>; rec: RunRecord } => {
      const had = new Set(loadLedger(g.dir).records.map(x => x.id));
      g.env.GH_ANSWER = answer; g.env.GH_EXIT = String(exit);
      const r = g.kg(['change', 'evidence', 'run', ...more, '--row', 'EV-2', '--packet', g.id, '--', ...command]);
      const rec = loadLedger(g.dir).records.find(x => !had.has(x.id));
      if (!rec) throw new Error(`no record was written: ${text(r)}`);
      return { r, rec };
    };
    const last = (r: { errOut: string }) => r.errOut.trim().split('\n').pop() ?? '';
    const show = () => g.kg(['change', 'evidence', 'show', '--row', 'EV-2', '--packet', g.id]).out;
    const retire = (id: string) => g.kg(['change', 'evidence', 'retire', id, '--reason', 'unchecked-merge test', '--packet', g.id]);
    const view = (json: string) => ['gh', 'run', 'view', '12', '--exit-status', '--json', json];

    if (part === 'result') {
      for (const [name, answer, json] of [
        ['no headSha in the answer', '{"conclusion":"success"}', 'conclusion'],
        ['a short headSha', `{"conclusion":"success","headSha":"${head.slice(0, 7)}"}`, 'headSha,conclusion'],
        ['an empty headSha', '{"conclusion":"success","headSha":""}', 'headSha,conclusion'],
      ] as const) {
        const x = record(answer, 0, view(json));
        const reason = `the answer of CI run 12 names no commit; record it with --json headSha,conclusion, then kg change evidence retire ${x.rec.id} --reason TEXT`;
        assert(x.r.status === 1 && last(x.r) === `kg change evidence: ${x.rec.id} does not prove its row: ${reason}`, `R-8: ${name}: the last line names the question to ask, exit 1`, `${x.r.status} ${text(x.r)}`);
        assert(!show().split('\n').includes('EV-2 pass') && show().includes(` failed: ${reason}: `), `R-8: ${name}: the row is not proven`, show());
        const re = g.kg(['change', 'evidence', 'rerun', '--packet', g.id]);
        assert(text(re).includes(`EV-2 CI run: needs a CI run of ${head.slice(0, 7)}`) && text(re).includes('--json headSha,conclusion') && text(re).includes(`kg change evidence retire ${x.rec.id} --reason TEXT`), `R-8: ${name}: rerun lists it with the question to ask`, text(re));
        g.kg(['change', 'evidence', 'sync', '--packet', g.id]);
        const lint = text(g.kg(['change', 'lint', '--complete', '--packet', g.id]));
        assert(lint.split('\n').some(l => l.includes('EV-2') && l.includes('names no commit')), `E-4: ${name}: the complete lint names it`, lint);
        retire(x.rec.id);
      }
      const green = record(`{"conclusion":"success","headSha":"${head}"}`, 0, view('headSha,conclusion'));
      assert(green.r.status === 0 && show().split('\n').includes('EV-2 pass'), 'R-8: with the commit the row is proven', `${text(green.r)} ${show()}`);
      const old = { ...green.rec } as RunRecord; delete old.ci_conclusion; delete old.ci_head_sha;
      assert(proofState(old, green.rec.diff_hash).state === 'ok', 'R-8: a record of an older kg, without a result, keeps its judgement');
      return;
    }

    for (const [name, answer, exit] of [['a wrong run number', 'could not find any workflow run with ID 12', 1], ['a red build', `{"conclusion":"failure","headSha":"${head}"}`, 1], ['a green build', `{"conclusion":"success","headSha":"${head}"}`, 0]] as const) {
      const x = record(answer, exit, view('headSha,conclusion'), ['--old-code']);
      const reason = `old-code run ${x.rec.id} asks a server and runs no test: how it ends does not show which test failed on the old code`;
      assert(x.r.status === 1 && last(x.r) === `kg change evidence: ${x.rec.id} does not prove its row: ${reason}`, `R-9: ${name} is no old-code proof`, `${x.r.status} ${text(x.r)}`);
      const j = proofState(x.rec, null);
      assert(j.state === 'failed' && j.reason === reason && !show().split('\n').includes('EV-2 pass'), `R-9: ${name}: the judge and the row say so`, show());
      if (name === 'a wrong run number') {
        g.kg(['change', 'evidence', 'sync', '--packet', g.id]);
        const lint = g.kg(['change', 'lint', '--complete', '--packet', g.id]);
        const fix = `run the test itself on the commit before the fix with --old-code, or attach the log of the red build with kg change evidence attach --old-code, then kg change evidence retire ${x.rec.id} --reason TEXT`;
        assert(text(lint).split('\n').some(l => l.includes(x.rec.id) && l.endsWith(`| fix: ${fix}`)), 'R-9: lint names the way out', text(lint));
        const q = join(g.repo.tmp, 'question.md');
        const asked = g.kg(['change', 'validate', '--packet', g.id, '--print-prompt', q]);
        assert(readFileSync(q, 'utf-8').split('\n').some(l => l.includes(x.rec.id) && /old code at [0-9a-f]{7}, does not count/.test(l)), 'R-9: the question of the validator says that the run does not count', text(asked));
      }
      retire(x.rec.id);
    }
    const plain = record('gone', 1, ['gh', 'run', 'view', '12']);
    g.kg(['change', 'evidence', 'sync', '--packet', g.id]);
    const hint = text(g.kg(['change', 'lint', '--complete', '--packet', g.id])).split('\n').filter(l => l.includes(plain.rec.id));
    assert(hint.length > 0 && !hint.some(l => l.includes('--old-code')), 'R-9: lint does not suggest --old-code for a failed question', hint.join('\n'));
    retire(plain.rec.id);
    const red = record('', 0, ['make', 'no-such-target'], ['--old-code']);
    const env0 = red.rec;
    for (const c of ['env A=b gh run view 12', 'gh run view abc', 'gh run watch 12 --exit-status', 'gh pr checks 23', 'nice -n 10 gh api repos/a/b/actions/runs/12', 'timeout 30s /opt/bin/gh run list', 'env -u GH_TOKEN gh pr checks 23', 'env -C /tmp -- A=b gh pr checks 23', 'env -S "gh pr checks 23"', 'env -iu GH_TOKEN gh pr checks 23', 'env -iS "gh pr" checks 23', 'env -uGH_TOKEN gh pr checks 23', 'timeout -vs KILL 60 gh run list', 'nice -n10 gh run list', 'env -i "-Sgh pr" checks 23', 'env "--split-string=A=b gh pr checks" 23', 'timeout -s KILL 60 gh run list', 'timeout --signal=KILL -k 5 60 nice gh run list', 'time -p gh run list', 'caffeinate -t 60 glab ci status', 'glab ci status', 'glab api projects/1/pipelines/2'])
      assert(proofState({ ...env0, command: c } as RunRecord, null).state === 'failed', `R-9: no old-code proof: ${c}`);
    for (const c of ['npx tsx scripts/gh-test.ts', 'npx tsx scripts/a-test.ts gh', 'grep -q gh docs/cli.md', 'env A=gh make gate', 'make gh', 'env -u gh make gate', 'env -iu gh make gate', 'env -ugh make gate', 'timeout -s KILL 60 npx tsx a.ts gh', 'nice -n 5 make gh'])
      assert(proofState({ ...env0, command: c } as RunRecord, null).state === 'ok', `R-9: still an old-code proof: ${c}`);
    assert(red.rec.exit_code > 0 && proofState(red.rec, null).state === 'ok', 'R-9: a failing test run counts as before', JSON.stringify(red.rec));
  } finally { g.cleanup(); }
}

function partDocs(): void {
  console.error('\n== docs ==');
  const doc = (f: string) => readFileSync(join(ROOT, f), 'utf-8');
  const table = doc('docs/hooks-deep-dive.md');
  assert(!table.includes('Merge or ready through') && !table.includes('Only opening a change is read from an api call'), 'R-10: the limits table no longer says that merges through an api call are unchecked');
  for (const w of ['inside a script file', '$((N + 1))', 'project number', 'mixed with a placeholder', 'Mark ready through `glab api`', 'merge train']) assert(table.split('\n').some(l => l.startsWith('|') && l.includes(w)), `R-10: the limits table names: ${w}`);
  const rules = doc('.claude/rules/pr-flow.md');
  for (const w of ['account_hash', 'unchecked-merge-test.ts', 'names no commit']) assert(rules.includes(w), `R-10: pr-flow.md names ${w}`);
  for (const f of ['docs/testing.md', 'docs/key-files.md']) assert(doc(f).includes('scripts/unchecked-merge-test.ts'), `R-10: ${f} names the test`);
}

const PARTS: Record<string, () => Promise<void> | void> = { merge: partMerge, account: partAccount, result: () => partProof('result'), question: () => partProof('question'), docs: partDocs };
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PARTS);
for (const n of names) { if (!PARTS[n]) { console.error(`unknown part ${n}`); process.exit(2); } await PARTS[n](); }
console.error(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
