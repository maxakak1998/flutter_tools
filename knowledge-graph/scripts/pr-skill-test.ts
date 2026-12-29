#!/usr/bin/env npx tsx
/**
 * The kg-work skill and what it relies on (spec 11.1, 11.2, 12, 4.2; workflow-tools appendix A8).
 *   Part A (task B1): kg pr new --grounding records grounding.kg; lint reports it.
 *   Part B (U6): the kg-work skill: line budget, shape, the kg pr subcommands, tools and skills it names exist, the rules it must state.
 *   (Part C, the kg pr setup skill copy, went with U6: kg init installs kg-work, tested in pr-setup-test and artifacts-test.)
 * Usage: npx tsx scripts/pr-skill-test.ts [A|B]
 */
import { spawnSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { makePrProject, writeBead, epicDescription, BEAD_REF, FIX_TITLE, TSX, CLI } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const SKILL = join(REPO, 'skills', 'kg-work', 'SKILL.md');

async function partA(): Promise<void> {
  console.error('\n📋 Part A: kg pr new --grounding (task B1)');
  const fx = makePrProject({ prefix: 'kg-skill-a-' });
  try {
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/x');
    writeBead(fx.kgDir, BEAD_REF, FIX_TITLE, epicDescription(fx.set()), 1, 'Kiet');
    const packetOf = (id: string) => JSON.parse(readFileSync(join(fx.kgDir, 'state', 'pr', id, 'packet.json'), 'utf-8'));
    let r = fx.kg(['pr', 'new', 'x', '--bead', BEAD_REF, '--grounding', 'maybe']);
    assert(r.status === 2 && r.errOut.includes('--grounding takes used, empty or unavailable') && !existsSync(join(fx.kgDir, 'state', 'pr', 'x')), 'an unknown value exits 2 before any packet is written', r.errOut);
    r = fx.kg(['pr', 'new', 'x', '--bead', BEAD_REF, '--grounding', 'empty']);
    assert(r.status === 0 && packetOf('x').grounding.kg === 'empty', '--grounding empty is recorded in packet.json (11.1)', r.out + r.errOut);
    r = fx.kg(['pr', 'lint']);
    assert(r.errOut.includes('info: packet.json grounding.kg is "empty"'), 'kg pr lint reports it as an info line', r.errOut);
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/y');
    r = fx.kg(['pr', 'new', 'y', '--bead', BEAD_REF]);
    assert(r.status === 0 && packetOf('y').grounding.kg === 'used', 'without the flag the packet says used (the default is unchanged)', r.out + r.errOut);
  } finally { fx.cleanup(); }
}

/** Logical paragraphs of the prose: fenced code and table rows are skipped; a list item with its continuation lines is one. */
function paragraphs(text: string): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  let fenced = false;
  const flush = () => { if (cur.length) out.push(cur); cur = []; };
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) { fenced = !fenced; flush(); continue; }
    if (fenced || line.startsWith('|')) { flush(); continue; }
    if (line.trim() === '') { flush(); continue; }
    if (/^(\d+\.|-) /.test(line)) flush();
    cur.push(line);
  }
  flush();
  return out;
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the kg-work skill (U6)');
  assert(existsSync(SKILL), 'skills/kg-work/SKILL.md ships in the KG source');
  assert(!existsSync(join(REPO, 'skills', 'kg-pr-flow')), 'skills/kg-pr-flow is gone (replaced by kg-work)');
  if (!existsSync(SKILL)) return;
  const text = readFileSync(SKILL, 'utf-8');
  const flat = text.replace(/\s+/g, ' ');
  const lines = text.split('\n').length - 1;
  assert(lines < 150, 'the skill is under 150 lines', `${lines}`);
  const longP = paragraphs(text.replace(/^---\n[\s\S]*?\n---\n/, '')).filter(p => p.length > 2);
  assert(longP.length === 0, 'no paragraph is longer than two lines', longP.map(p => p[0].slice(0, 40)).join(' | '));
  const fm = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(text);
  assert(fm?.[1] === 'kg-work', 'frontmatter name kg-work');
  const desc = fm?.[2] ?? '';
  assert(desc.startsWith('Use when') && desc.length <= 300 && desc.includes('/kg-work'), 'the description starts with "Use when", has at most 300 characters and names /kg-work', `${desc.length}: ${desc}`);
  const sections = ['## Invariants', '## Blocks', '## If-then', '## Classify', '## Examples'];
  assert(sections.every(h => text.includes(`\n${h}\n`)) && /```\nrequest -> [^`]*```/.test(text), 'sections: flow, invariants, blocks, if-then, classification, examples');
  const exampleBlock = text.slice(text.indexOf('## Examples'));
  assert((exampleBlock.match(/^- \*\*/gm) ?? []).length === 3, 'three examples (screenshot bug, production hotfix, feature from a design link)');
  assert((text.match(/^\d+\. \*\*/gm) ?? []).length === 10, 'ten numbered blocks');
  assert(/^\| If \| Then \|$/m.test(text) && /^\| Class \| Do \|$/m.test(text) && [1, 2, 3, 4].every(n => new RegExp(`^\\| ${n}\\. `, 'm').test(text)), 'the if-then table has two columns; the classification table has classes 1 to 4');
  const writes = [...text.matchAll(/kg change bead write <ref> --file F --version N/g)];
  const unrefreshed = writes.filter(m => !text.slice(m.index!, m.index! + 400).includes('kg change bead refresh'));
  assert(writes.length === 3 && unrefreshed.length === 0, 'R-4: each of the three places that name bead write <ref> --version N also names kg change bead refresh', `places ${writes.length}; without refresh ${unrefreshed.length}`);
  const help = spawnSync(TSX, [CLI, 'pr', '--help'], { cwd: REPO, encoding: 'utf-8', env: { ...process.env, CLAUDE_PROJECT_DIR: '' } });
  const subs = new Set((/subcommands: (.*)/.exec(help.stderr ?? '')?.[1] ?? '').split(', '));
  const named = [...new Set([...text.matchAll(/kg change ([a-z-]+)/g)].map(m => m[1]))];
  const unknownSubs = named.filter(s => !subs.has(s));
  assert(named.length >= 8 && unknownSubs.length === 0, 'every kg change subcommand the skill names exists', `named ${named.join(',')}; unknown ${unknownSubs.join(',')}`);
  const cli = readFileSync(join(REPO, 'src', 'cli.ts'), 'utf-8');
  const others = [...new Set([...text.matchAll(/`kg ([a-z-]+)/g)].map(m => m[1]))].filter(c => c !== 'pr');
  assert(others.every(c => cli.includes(`case '${c}':`)), 'every other kg command the skill names is a CLI command', others.join(','));
  const client = readFileSync(join(REPO, 'src', 'client.ts'), 'utf-8');
  const tools = [...new Set([...text.matchAll(/`((?:knowledge|issue|state|life|goal|decision|attachment|session)_[a-z_]+)(?: \{[^`]*)?`/g)].map(m => m[1]))];
  const unregistered = tools.filter(t => !client.includes(`'${t}'`));
  assert(tools.length >= 8 && unregistered.length === 0, 'every MCP tool the skill names is registered in src/client.ts', `tools ${tools.join(',')}; unregistered ${unregistered.join(',')}`);
  const list = JSON.parse(readFileSync(join(REPO, 'artifacts.json'), 'utf-8')).artifacts as { source: string }[];
  const skills = [...new Set([...text.matchAll(/`(kg-[a-z-]+|knowledge-graph-guide)`/g)].map(m => m[1]))];
  const missing = skills.filter(n => !list.some(e => e.source === `skills/${n}/SKILL.md`));
  assert(skills.length >= 5 && missing.length === 0, 'every skill the skill names is an artifacts.json entry', `skills ${skills.join(',')}; missing ${missing.join(',')}`);
  const must: Array<[string, string]> = [
    ['reviewed the Epic and the output contract with you in chat', 'no code before the person reviews (no approval command, decision 07a5a90c)'],
    ['kg change tick T-x', 'the tick of block 7'],
    ['kg change evidence run --row', 'the proof of block 6'],
    ['`kg change validate --early` in the background', 'block 6: the early read, once the last task is committed and before its proofs'],
    ['it prints `ticked T-x`', 'block 7: a tick, no commit line (knowle-xnzgw4r)'],
    ['Work-in-progress commits inside a task are fine', 'owner ruling f647c429'],
    ['--short', 'the hotfix example uses the short set'],
    ['Irreversible actions', 'the irreversible list stops for the person'],
    ['Never ask the person to run one', 'the agent runs every kg command'],
    ['git switch -c <slug>', 'review HIGH 2: the packet gets its own branch'],
    ['/tmp/<slug>-epic.md', 'review HIGH 3: the Epic is drafted and checked before the bead exists'],
    ['kg change bead write --new --file /tmp/<slug>-epic.md', 'review HIGH 3: the Epic is the bead description'],
    ['commit the code with `Refs:`', 'review HIGH 1: the code is committed before the proof'],
    ['on a clean tree', 'review HIGH 1: a run on a dirty tree proves nothing'],
    ['<bead>/<packet>/<T-id>', 'review MED 2: the step ref form'],
    ['`kg change export --url <address>`', 'review MED 5: the export'],
    ['sources.json', 'review MED 6: sources'],
    ['--grounding empty|unavailable', 'review MED 6: grounding'],
    ['kg change templates show --short', 'review MED 6: the short set'],
    ['kg change feedback <file>', 'review MED 6: a review file comes back'],
    ['packet unfilled: fill it', 'review MED 3: the hook fix names both cases'],
    ['`goal_clear`, new branch, `kg change new`', 'class 4 of the classification (commit or stash first, new branch)'],
    ['never `issue_*` on a step', 'step beads are derived'],
    ['`kg change evidence attach --row <ids> --steps "<replay steps>" <file>`', 'U6b: a file is attached as proof, with its replay steps'],
    ['the person reviews them on their machine', 'U6b: the person reviews the evidence files locally before the push'],
    ['run the command it prints', 'U6b: export prints the one host command'],
    ['a recording or screenshots for a UI, a request/response transcript or logs for an API, a test report for QC, a query result for data', 'U6b: evidence that fits the team, not only screenshots'],
    ['the person asks whether X is done, or where the evidence is', 'U6b: the if-then row for a status question'],
    ['outside the work tree', 'U6b M4: capture outside the work tree'],
    ['`kg change evidence detach <id>` drops one', 'U6b H1: detach'],
    ['`issue_show` on the bead (its `evidence` section)', 'U6b: issue_show carries the evidence section'],
    ['read the report (a ticket, screenshot, log or message)', 'U6b: a report is not only a screenshot'],
    ['`kg change lint --planning` (it judges the plan only', 'R-7: block 4 uses the planning scope'],
    ['done when `--planning` exits 0 and the person said yes', 'R-7: block 4 is done at a clean planning lint'],
    ['a proof run fails | write a `- [PB-n]` item in the task file\'s problem list', 'R-9: a failed run is explained in the problem list'],
    ['names the run id (`r-xxxxxxxx`)', 'R-9: the Problems item names the run'],
    ['`kg change evidence run --old-code --row <ids> -- <test command>`', 'R-9: a test that must fail on the old code is recorded with --old-code'],
    ['`kg change status --resume`, then `kg change evidence rerun`; untick only the tasks it marks `--undo`', 'R-9: after a restart, resume and redo what is listed'],
    ['A proof that needs the pushed commit (the checks on the host) cannot pass before the push, so the order is: push, `kg change export --draft`, run the draft open it prints, `kg change export --draft --url <address>`, wait for the checks on the host, prove the row and tick its task, `kg change gate`, `kg change export --url <address>`, then mark ready', 'handover-flow R-6: the order for a proof that needs the pushed commit'],
    ['take it back to draft with its push: `gh pr ready --undo <n> && git push` (GitLab: `glab mr update <n> --draft && git push`)', 'handover-flow R-6: a fix after a ready hand-over goes back to draft with its push'],
    ['## Urgent', 'knowle-0579qjm: the urgent block'],
    ['Only the person declares urgent', 'knowle-0579qjm BR-1: an agent never marks a task urgent'],
    ['git worktree add -b hotfix/<slug> <repo>/.claude/worktrees/<slug> <target>', 'knowle-0579qjm AC-3: the lead makes the worktree on hotfix/<slug>'],
    ['`kg change bead write --new --priority p0 --file F` a p0 bead', 'knowle-0579qjm AC-3: the lead makes a p0 bead'],
    ['`kg change new <slug> --bead <ref> --urgent`', 'knowle-0579qjm AC-1: the teammate opens the urgent packet'],
    ['`kg change review --person`', 'knowle-0579qjm AC-4: the person\'s one review is recorded before the merge'],
    ['a brief to an agent that cannot write files (a plan or read-only agent) | name the file the lead saves its report to', 'R-10: a brief to an agent that cannot write files names the file the lead saves its report to'],
    ['`kg change epic review --file /tmp/<slug>-epic.md`', 'knowle-mpwa6d9 AC-1: the Epic is reviewed by an agent in block 4'],
    ['`kg change new <slug> --bead <ref>` (it refuses without a current review of the Epic text', 'knowle-mpwa6d9 AC-3: kg change new needs the Epic review'],
    ['`kg change output review` (the same review for the output contract)', 'knowle-mpwa6d9 AC-1: the output contract is reviewed by an agent'],
    ['no current agent review: `kg change epic review <ref>` or `kg change output review`', 'knowle-mpwa6d9 AC-4: the if-then row for the commit gate'],
    ['## Autonomy', 'knowle-mpwa6d9 AC-6: the autonomy block'],
    ['--review agent --author-model <the model that writes the code>', 'knowle-mpwa6d9 AC-6: the packet is opened in autonomy mode'],
    ["(V4; choose the validator's model with `code_validator.model`)", 'knowle-mpwa6d9 BR-6: V4, another model validates'],
    ['`owner` means stop and record', 'knowle-9xbm4fb BR-1: an owner point stops and writes a record'],
    ['Approve <point> <id>?', 'knowle-d0n51rt BR-3: the message of a person stop ends with the question line'],
    ['`agent` means no stop and no record', 'knowle-9xbm4fb BR-2: an agent point neither stops nor writes a record'],
    ['keep the module ids it prints', 'knowle-8py7a86 R-10: Locate keeps the module ids'],
    ['record the module ids of block 2 on the bead, `issue_update {issue_ref: <ref>, modules: [<ids>]}` (no reason for the first modules), then `kg change new <slug> --bead <ref>`', 'knowle-8py7a86 R-10: Plan records the modules before kg change new'],
    ['lint gives `O3` (the change touches a module the bead does not name) | `issue_update {issue_ref, modules: [<all ids>], modules_reason: "<why the work spans it>"}`', 'knowle-8py7a86 R-10: the O3 if-then row'],
  ];
  for (const stale of ['media evidence command: next unit', 'a screenshot, a ticket']) assert(!flat.includes(stale), `U6b: the old wording is gone: ${stale}`);
  for (const [phrase, why] of must) assert(flat.includes(phrase), `the skill states: ${why}`, phrase);
  const install = join(REPO, '.claude', 'skills', 'kg-work', 'SKILL.md');
  assert(existsSync(install) && readFileSync(install, 'utf-8') === text, 'knowle-8py7a86 R-10: this repository\'s install copy of the skill is the shipped copy');
  assert(!/links confirm/.test(text), 'it never tells the person to run the terminal-only link confirmation');
  assert(!/\bCI\b/.test(text), 'no CI job (decision 4c6617c7)');
}

async function main(): Promise<void> {
  const only = process.argv[2];
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
