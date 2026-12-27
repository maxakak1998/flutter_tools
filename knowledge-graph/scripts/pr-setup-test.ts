#!/usr/bin/env npx tsx
/**
 * `kg pr setup` (settings, --check; the skill copy went in U6) and the cut of `kg pr remove` (spec 4.2, tests 14.5 "setup").
 * A scratch repo with a temp HOME; setup-hooks.sh needs jq.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeRepo, commitAll, gitc, GIT_ENV } from './fixtures/pr-git.js';
import { TSX, CLI } from './fixtures/pr-fixture.js';
import { flowRequired, instructionBlock, BLOCK_BEGIN, BLOCK_END } from '../src/pr/setup.js';

const ROOT = new URL('..', import.meta.url).pathname;
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const repo = makeRepo('kg-pr-setup-');
const root = repo.root;
const kgDir = join(root, '.knowledge-graph');
mkdirSync(kgDir, { recursive: true });
writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ project_id: 'setup-test', project_name: 'setup-test' }));
commitAll(root, 'kg init');
const home = join(repo.tmp, 'home');
mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
writeFileSync(join(home, '.knowledge-graph', 'knowledge.json'), JSON.stringify({ agents: { launchers: { claude: ['node'] } } }));
const env = { ...process.env, ...GIT_ENV, HOME: home, KG_SETTINGS: '', CLAUDE_CODE_SESSION_ID: '', CLAUDE_PROJECT_DIR: '' };
const kg = (args: string[]) => {
  const r = spawnSync(TSX, [CLI, ...args], { cwd: root, env, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
};
const skillDst = join(root, '.claude', 'skills', 'kg-work', 'SKILL.md');
const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf-8') : null);
const agentsMd = join(root, 'AGENTS.md');
const geminiMd = join(root, 'GEMINI.md');
const watched = [join(kgDir, 'settings.json'), join(root, '.gitignore'), agentsMd, geminiMd];
const check = () => { const r = kg(['pr', 'setup', '--check']); return { ...r, fails: r.out.split('\n').filter(l => l.startsWith('FAIL: ')) }; };

try {
  console.error('\n📋 setup writes config, copies no skill (task C2, U6)');
  let r = kg(['pr', 'setup']);
  assert(r.status === 0, 'setup: exit 0', r.err);
  assert(JSON.parse(readFileSync(join(kgDir, 'settings.json'), 'utf-8')).pr?.version === 1, 'setup writes the pr section');
  assert(!existsSync(join(root, '.claude', 'skills')) && !r.out.includes('skill'), 'setup copies no skill and prints no skill line (U6: kg init installs kg-work)', r.out);
  assert(r.out.includes('next: run kg setup-hooks'), 'setup tells the author to run kg setup-hooks', r.out);
  const snap = JSON.stringify(watched.map(read));
  r = kg(['pr', 'setup']);
  assert(r.status === 0 && JSON.stringify(watched.map(read)) === snap, 'a second run changes nothing');
  assert((read(join(root, '.gitignore')) ?? '').split('.knowledge-graph/settings.local.json').length === 2, 'the ignore line is written once');
  assert((read(join(root, '.gitignore')) ?? '').split('\n').filter(l => l === '.knowledge-graph/.write-*.tmp').length === 1, 'setup adds the line for the second file of a save once (knowle-d1pphpc R-5)');
  assert(!existsSync(join(kgDir, 'settings.local.json')), 'no local settings file is created');

  console.error('\n📋 --check (task C2)');
  let c = check();
  assert(c.status === 1 && c.fails.some(l => l.includes('kg-pr-gate.sh')), '--check before kg setup-hooks: FAIL on the hook', c.out);
  if (spawnSync('jq', ['--version']).status !== 0) assert(false, 'jq is installed (setup-hooks.sh needs it)');
  const sh = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: root, env, encoding: 'utf-8' });
  assert(sh.status === 0, 'setup-hooks.sh installs the hooks', sh.stderr);
  c = check();
  assert(c.status === 0 && c.fails.length === 0, '--check passes after setup and setup-hooks', c.out);
  assert(/^ok: .*settings/m.test(c.out) && /^ok: .*kg-pr-gate\.sh/m.test(c.out) && /^ok: .*settings\.local\.json/m.test(c.out)
    && /^ok: template set /m.test(c.out) && !/SKILL\.md/.test(c.out) && /^ok: Launcher claude: node \(user\)/m.test(c.out) && /^ok: Runner code_validator: claude: node -p /m.test(c.out) && /^ok: Runner epic_reviewer: claude: node -p /m.test(c.out) && /^ok: Runner output_reviewer: claude: node -p /m.test(c.out), '--check prints one line per item', c.out);
  r = kg(['pr', 'templates', 'init']);
  c = check();
  assert(r.status === 0 && c.status === 1 && c.fails.some(l => l.includes('K1 template')), '--check fails when the template folder is untracked', c.out);
  gitc(root, 'add', '.knowledge-graph/pr-templates');
  gitc(root, 'commit', '-q', '-m', 'templates');
  c = check();
  assert(c.status === 0, '--check passes once the template folder is committed', c.out);

  console.error('\n📋 --check names a review text of the project copy that differs from the shipped one (knowle-ktyjo2w)');
  const copyRel = '.knowledge-graph/pr-templates';
  const copy = join(root, copyRel);
  const review = join(copy, 'REVIEW_PROMPT.md');
  const base = gitc(root, 'rev-parse', 'HEAD').trim();
  const info = (name: string) => `info: ${copyRel}/${name} differs from the shipped text, so this project may miss newer review rules | fix: kg change templates init --force (replaces every file of the copy, keeps the old copy aside), put your own edits back, commit`;
  const named = (out: string) => out.split('\n').filter(l => l.includes('differs from the shipped text'));
  const edit = (f: string) => writeFileSync(f, `${readFileSync(f, 'utf-8')}\nOur own note.\n`);
  const commitCopy = () => { gitc(root, 'add', '-A', copyRel); gitc(root, 'commit', '-q', '-m', 'copy'); };
  const restore = () => { gitc(root, 'rm', '-rqf', '--ignore-unmatch', copyRel); rmSync(copy, { recursive: true, force: true }); gitc(root, 'checkout', base, '--', copyRel); gitc(root, 'commit', '-q', '--allow-empty', '-m', 'restore'); };
  assert(named(c.out).length === 0, 'E-2: a copy equal to the shipped set: no information line', c.out);

  edit(review); commitCopy();
  c = check();
  const out = c.out.split('\n');
  const at = out.findIndex(l => l.startsWith('ok: template set '));
  assert(at >= 0 && out[at + 1] === info('REVIEW_PROMPT.md') && named(c.out).length === 1, 'R-6: a differing review text: one information line after the template set line', c.out);
  assert(c.status === 0 && c.fails.length === 0, 'R-6: the information line leaves the exit code at 0', c.out);

  rmSync(geminiMd);
  c = check();
  assert(c.status === 1 && named(c.out)[0] === info('REVIEW_PROMPT.md') && c.fails.some(l => l.includes('GEMINI.md')), 'E-5: another check fails: the line and the failure are both printed, exit 1', c.out);
  kg(['pr', 'setup']);

  restore(); edit(join(copy, 'EPIC.md')); commitCopy();
  c = check();
  assert(c.status === 0 && named(c.out).length === 0, 'E-3: only another file differs: no information line', c.out);

  restore(); edit(join(copy, 'VALIDATION_PROMPT.md')); commitCopy();
  c = check();
  assert(c.status === 0 && named(c.out).length === 1 && named(c.out)[0] === info('VALIDATION_PROMPT.md').replace('newer review rules', 'newer validation rules'), 'knowle-nj1tn3i R-15: a differing validate text: its own information line, exit 0', c.out);

  const k1 = (what: string) => {
    c = check();
    assert(c.status === 1 && c.fails.some(l => l.includes('K1 template')) && named(c.out).length === 0, `E-4: ${what}: the K1 line and no information line`, c.out);
  };
  restore(); edit(review);
  k1('an uncommitted edit of the review text');
  restore(); rmSync(review);
  k1('a missing review text');
  gitc(root, 'rm', '-rqf', copyRel); gitc(root, 'commit', '-q', '-m', 'no copy');
  c = check();
  assert(c.status === 0 && named(c.out).length === 0, 'E-1: no project copy: no information line', c.out);
  kg(['pr', 'templates', 'init']); edit(review);
  k1('a copy that was never committed');
  rmSync(copy, { recursive: true, force: true });

  restore();
  renameSync(review, join(copy, 'MY_REVIEW.md'));
  renameSync(join(copy, 'REVIEW_PROMPT.roles.json'), join(copy, 'MY_REVIEW.roles.json'));
  for (const f of ['set.json', 'MY_REVIEW.roles.json']) writeFileSync(join(copy, f), readFileSync(join(copy, f), 'utf-8').replace(/"REVIEW_PROMPT"/g, '"MY_REVIEW"'));
  commitCopy();
  c = check();
  assert(c.status === 0 && named(c.out).length === 0, 'E-6: a renamed review text with the shipped words: no information line', c.out);
  edit(join(copy, 'MY_REVIEW.md')); commitCopy();
  c = check();
  assert(c.status === 0 && named(c.out)[0] === info('MY_REVIEW.md'), 'E-6: a renamed review text that differs: the line prints the copy\'s own name', c.out);
  restore();

  console.error('\n📋 the instruction blocks of AGENTS.md and GEMINI.md (Epic knowle-uwl16pz R-7, R-8)');
  const block = instructionBlock();
  assert(block.startsWith(BLOCK_BEGIN) && block.trimEnd().endsWith(BLOCK_END) && block.includes('kg change gate'), 'the block is marked and names the gate');
  assert(read(agentsMd) === `${block}\n` && read(geminiMd) === `${block}\n`, 'setup created both files holding the block', String(read(agentsMd)));
  assert(!/skill/i.test(block), 'the block names no Claude Code skill (codex and gemini have none of ours)');
  // text outside the markers is never touched (BR-6)
  const head = '# Team rules\nkeep me\n\n';
  const tail = '\n## Tail\nme too, no trailing newline';
  writeFileSync(agentsMd, `${head}${block}\n${tail}`);
  r = kg(['pr', 'setup']);
  assert(r.status === 0 && read(agentsMd) === `${head}${block}\n${tail}`, 'a file with the current block between team text is left byte for byte', r.out);
  assert(r.out.includes('AGENTS.md') && r.out.includes('GEMINI.md'), 'setup says what it did to each file', r.out);
  // an edited block: --check flags it, setup restores it, the team text stays
  writeFileSync(agentsMd, `${head}${block.replace('kg change gate', 'kg change nothing')}\n${tail}`);
  c = check();
  assert(c.status === 1 && c.fails.some(l => l.includes('AGENTS.md') && /edited|older/.test(l) && l.includes('fix: kg change setup')), '--check: an edited block is a FAIL with its fix', c.out);
  r = kg(['pr', 'setup']);
  assert(read(agentsMd) === `${head}${block}\n${tail}` && check().status === 0, 'E-8: setup restores the block and keeps the text around it', String(read(agentsMd)));
  // Epic knowle-nxvw46h (E-10): a block that main 1d42b1e wrote (kg pr words) is judged older, then rewritten between the same markers
  const OLD_BLOCK = "<!-- kg-pr-flow:begin -->\n## KG PR flow (written by `kg pr setup`; text between the markers is overwritten)\nEvery change goes through a work packet: the files of the project template set (`kg pr status` lists them slot by slot), one of them an approved KG bead.\nThis agent has no kg hook, so run the checks yourself:\n- Start with `kg pr status`. No packet on your branch: `kg pr new <slug> --bead <ref>`.\n- While you work: `kg pr lint`; prove each task with `kg pr evidence run --row <ids> -- <command>`, then `kg pr tick T-x`.\n- Before you hand over, `kg pr lint --complete` and `kg pr gate` must both exit 0.\n- Every commit for the bead ends with the trailer `Refs: <bead ref>`.\n- Packet files stay on this machine; never commit or push them.\n<!-- kg-pr-flow:end -->";
  writeFileSync(agentsMd, `${head}${OLD_BLOCK}\n${tail}`);
  c = check();
  assert(c.status === 1 && c.fails.some(l => l.includes('AGENTS.md') && /edited|older/.test(l) && l.includes('fix: kg change setup')), 'E-10: a block written by the older kg fails --check, the fix names kg change setup', c.out);
  r = kg(['change', 'setup']);
  assert(read(agentsMd) === `${head}${block}\n${tail}` && check().status === 0, 'E-10: kg change setup rewrites only the text between the markers', String(read(agentsMd)));
  const snap1 = JSON.stringify(watched.map(read));
  kg(['change', 'setup']);
  assert(JSON.stringify(watched.map(read)) === snap1, 'E-10: a second run writes nothing');
  // a missing file and a file without the block
  rmSync(geminiMd);
  c = check();
  assert(c.fails.some(l => l.includes('GEMINI.md') && l.includes('missing') && l.includes('fix: kg change setup')), '--check: a missing file is a FAIL', c.out);
  writeFileSync(agentsMd, '# Team rules\nno trailing newline');
  c = check();
  assert(c.fails.some(l => l.includes('AGENTS.md') && l.includes('no change-flow block')), '--check: a file with no block is a FAIL', c.out);
  r = kg(['pr', 'setup']);
  assert(read(agentsMd) === `# Team rules\nno trailing newline\n\n${block}\n` && read(geminiMd) === `${block}\n`, 'setup appends after a blank line and recreates the missing file');
  const snap2 = JSON.stringify(watched.map(read));
  kg(['pr', 'setup']);
  assert(JSON.stringify(watched.map(read)) === snap2 && check().status === 0, 'R-7: another run changes nothing and --check passes');
  // a begin marker with no end: refused, nothing written
  writeFileSync(agentsMd, `top\n${BLOCK_BEGIN}\nhalf`);
  r = kg(['pr', 'setup']);
  assert(r.status === 2 && /end marker/.test(r.err) && read(agentsMd) === `top\n${BLOCK_BEGIN}\nhalf`, 'a begin marker with no end marker: exit 2, the file untouched', r.err);
  writeFileSync(agentsMd, `${block}\n`);

  console.error('\n📋 remove is cut; flowRequired (U5a)');
  r = kg(['pr', 'remove']);
  assert(r.status !== 0 && existsSync(join(kgDir, 'settings.json')), 'kg pr remove no longer exists and deletes nothing', r.out + r.err);
  assert(!flowRequired(root), 'flowRequired is false with no installed.json');
  writeFileSync(join(kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-pr-flow/SKILL.md': 'abc' } }));
  assert(!flowRequired(root), 'flowRequired is false while kg-work is not recorded (other skills do not count)');
  writeFileSync(join(kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc' } }));
  assert(flowRequired(root), 'flowRequired is true once installed.json records the kg-work skill');
  writeFileSync(join(kgDir, 'installed.json'), '{ not json');
  assert(!flowRequired(root), 'flowRequired is false for an unreadable installed.json');
  rmSync(join(kgDir, 'installed.json'));

  console.error('\n📋 kg init adopts only with kg-work recorded; M1; doctor (U5a review)');
  const sj = join(kgDir, 'settings.json');
  const hasPr = () => { try { return JSON.parse(readFileSync(sj, 'utf-8')).pr !== undefined; } catch { return false; } };
  rmSync(sj, { force: true });
  // U6: kg init itself installs and records kg-work, so "init without a record" no longer exists; the doctor line is still gated on the record.
  r = kg(['doctor']);
  assert(/change flow\b.*\boff\b.*kg init/.test(r.out) && !/change flow.*no pr section.*fix/.test(r.out), 'doctor: without the kg-work record and without a pr section: the one `off` line naming kg init, not the failure line (AC-3)', r.out);
  writeFileSync(join(kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
  r = kg(['doctor']);
  assert(/change flow.*no pr section.*fix: kg init/.test(r.out.replace(/\n\s+/g, ' ')), 'doctor: change flow fails once required and the section is missing', r.out);
  r = kg(['init']);
  assert(r.status === 0 && hasPr() && r.out.includes('wrote the pr section'), 'H1: kg init with a kg-work record writes the pr section', r.out + r.err);
  r = kg(['doctor']);
  assert(/change flow/.test(r.out) && !/change flow.*no pr section/.test(r.out.replace(/\n\s+/g, ' ')), 'doctor: change flow ok once adopted', r.out);
  r = kg(['init']);
  assert(r.out.includes('pr section present'), 'a second kg init says the section is present', r.out);
  const obj = JSON.parse(readFileSync(sj, 'utf-8')); obj.pr.enabled = false; writeFileSync(sj, JSON.stringify(obj));
  r = kg(['init']);
  assert(JSON.parse(readFileSync(sj, 'utf-8')).pr.enabled === undefined && r.out.includes('"enabled": false'), 'M1: kg init removes enabled:false and says so', r.out);
  obj.pr.enabled = false; writeFileSync(sj, JSON.stringify(obj));
  r = kg(['pr', 'setup']);
  assert(JSON.parse(readFileSync(sj, 'utf-8')).pr.enabled === undefined && r.out.includes('flow is on again'), 'M1: kg pr setup repairs a disabled section too', r.out);
  rmSync(join(kgDir, 'installed.json'), { force: true });

  console.error('\n📋 kg init installs kg-work, so the flow is required (U6)');
  rmSync(join(kgDir, 'installed.json'), { force: true });
  r = kg(['init']);
  assert(r.status === 0 && read(skillDst) === read(join(ROOT, 'skills', 'kg-work', 'SKILL.md')) && flowRequired(root), 'kg init copies skills/kg-work and records it: flowRequired is true', r.out + r.err);
  assert(!existsSync(join(root, '.claude', 'skills', 'kg-pr-flow')), 'kg init installs no kg-pr-flow');

  console.error('\n📋 checker settings: new projects, renames, fills, notes (Epic knowle-8n6fcpe, R-1, R-6)');
  const lp = join(kgDir, 'settings.local.json');
  const up = join(home, '.knowledge-graph', 'knowledge.json');
  const userBase = { agents: { launchers: { claude: ['node'] } } };
  const put = (f: string, o: unknown) => writeFileSync(f, typeof o === 'string' ? o : JSON.stringify(o, null, 2));
  const reset = (shared: unknown | null, local: unknown | null, user: object = {}) => {
    if (shared === null) rmSync(sj, { force: true }); else put(sj, shared);
    if (local === null) rmSync(lp, { force: true }); else put(lp, local);
    put(up, { ...userBase, ...user });
  };
  const jr = (f: string): any => JSON.parse(readFileSync(f, 'utf-8'));
  const RENAMED = 'renamed the old checker settings in .knowledge-graph/settings.json; commit it';
  const RENAMED_LOCAL = 'renamed the old checker settings in .knowledge-graph/settings.local.json';
  const FILLED = 'filled the missing checker settings in .knowledge-graph/settings.json; commit it';
  const noteOf = (k: string) => `note: ~/.knowledge-graph/knowledge.json sets ${k}, which the shared file now sets too, so it is no longer used | fix: move it to .knowledge-graph/settings.local.json`;
  const noRename = (t: string) => !t.includes('renamed the old') && !t.includes('filled the missing') && !t.includes('note:');

  // R-1: a new project gets the three blocks and no old name
  reset(null, null);
  r = kg(['change', 'setup']);
  let sh1 = jr(sj).pr;
  assert(r.status === 0 && r.out.includes('wrote the pr section') && noRename(r.out), 'R-1: a new project: wrote the pr section, no rename or fill line', r.out + r.err);
  assert(sh1.epic_reviewer?.model === 'opus' && sh1.output_reviewer?.timeout_seconds === 600 && sh1.code_validator?.max_diff_bytes === undefined && sh1.code_validator?.required === false && sh1.steps === undefined && sh1.reviewer === undefined && sh1.validator === undefined && sh1.gate?.require_validation === undefined, 'R-1: the new section holds the three blocks and no old name', JSON.stringify(sh1));
  // E-15: a new project whose user file sets code_validator.model: the note, and still no rename or fill line
  reset(null, null, { pr: { code_validator: { model: 'sonnet' } } });
  r = kg(['change', 'setup']);
  assert(r.out.includes('wrote the pr section') && r.out.includes(noteOf('pr.code_validator.model')) && !r.out.includes('renamed the old') && !r.out.includes('filled the missing') && !r.out.includes('pr.code_validator.runner, which'), 'E-15: a new section prints the note for the user file field and no rename or fill line', r.out);

  // E-10: a format-23 project through kg init
  const old23 = { pr: { version: 1, target_branch: 'main', steps: { validate: { runner: 'claude' }, review: { runner: 'claude' } }, reviewer: { timeout_seconds: 900 }, validator: { timeout_seconds: 1500, max_diff_bytes: 400000 }, gate: { require_validation: true, accepted_status: ['pass'], require_bead_ref: true }, remote: 'origin', evidence: { tail_lines: 20 }, runners: { claude: { model: 'sonnet' } } } };
  reset(old23, { pr: { steps: { validate: { runner: 'claude' } }, gate: { require_validation: false } } });
  const userBytes = readFileSync(up, 'utf-8');
  writeFileSync(join(kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
  r = kg(['init']);
  const sh2 = jr(sj).pr; const lo2 = jr(lp).pr;
  assert(r.status === 0 && r.out.includes(RENAMED) && r.out.includes(RENAMED_LOCAL), 'E-10: kg init prints the shared and the local rename line', r.out + r.err);
  assert(sh2.steps === undefined && sh2.reviewer === undefined && sh2.validator === undefined && sh2.gate?.require_validation === undefined && JSON.stringify(sh2.runners) === '{}', 'E-10: no old name left in the shared file; runners stays, emptied', JSON.stringify(sh2));
  assert(sh2.epic_reviewer?.runner === 'claude' && sh2.output_reviewer?.runner === 'claude' && sh2.epic_reviewer.timeout_seconds === 900 && sh2.output_reviewer.timeout_seconds === 900 && sh2.code_validator?.runner === 'claude' && sh2.code_validator.model === 'sonnet' && sh2.code_validator.timeout_seconds === 1500 && sh2.code_validator.max_diff_bytes === undefined && r.out.includes('removed pr.validator.max_diff_bytes (no longer used) from .knowledge-graph/settings.json; commit it') && sh2.code_validator.required === true, 'E-10: every old value moved to its new key', JSON.stringify(sh2));
  assert(sh2.epic_reviewer.model === 'opus' && sh2.output_reviewer.model === 'opus', 'E-10: the missing reviewer models are filled with their built-in value');
  assert(sh2.version === 1 && sh2.target_branch === 'main' && sh2.remote === 'origin' && sh2.evidence.tail_lines === 20 && JSON.stringify(sh2.gate) === '{"accepted_status":["pass"],"require_bead_ref":true}', 'E-10: every other key keeps its value');
  assert(JSON.stringify(lo2) === '{"code_validator":{"runner":"claude","required":false}}', 'E-10: the local file ends with code_validator.runner and code_validator.required only', JSON.stringify(lo2));
  assert(readFileSync(up, 'utf-8') === userBytes, 'E-10: the user file is byte-identical');
  const before2 = [readFileSync(sj, 'utf-8'), readFileSync(lp, 'utf-8')];
  r = kg(['init']);
  assert(readFileSync(sj, 'utf-8') === before2[0] && readFileSync(lp, 'utf-8') === before2[1] && noRename(r.out) && r.out.includes('pr section present'), 'E-10: a second kg init leaves both files byte-identical and prints no rename line or note', r.out);
  rmSync(join(kgDir, 'installed.json'), { force: true });

  // E-11: a note only for a field setup filled and the user file sets
  reset({ pr: { version: 1 } }, null, { pr: { reviewer: { timeout_seconds: 900 } } });
  r = kg(['change', 'setup']);
  assert(r.out.includes(FILLED) && !r.out.includes('renamed the old') && r.out.includes(noteOf('pr.epic_reviewer.timeout_seconds')) && r.out.includes(noteOf('pr.output_reviewer.timeout_seconds')) && !r.out.includes('sets pr.code_validator'), 'E-11: the user file sets reviewer.timeout_seconds, the shared file lacks the blocks: fill line and the two notes', r.out);
  reset({ pr: { version: 1, validator: { timeout_seconds: 900 } } }, null, { pr: { code_validator: { timeout_seconds: 5 } } });
  r = kg(['change', 'setup']);
  assert(r.out.includes(RENAMED) && !r.out.includes('sets pr.code_validator.timeout_seconds'), 'E-11: a renamed field gets no note', r.out);

  // E-14: both names in one shared file
  reset({ pr: { version: 1, validator: { timeout_seconds: 900 }, code_validator: { timeout_seconds: 1500 }, gate: { require_validation: true }, runners: { claude: { model: 'opus' } } } }, null);
  kg(['change', 'setup']);
  const sh3 = jr(sj).pr;
  assert(sh3.code_validator.timeout_seconds === 1500 && sh3.validator === undefined && sh3.gate === undefined && JSON.stringify(sh3.runners) === '{}' && sh3.code_validator.required === true, 'E-14: only code_validator.timeout_seconds 1500 is left; the emptied gate is removed, runners: {} stays', JSON.stringify(sh3));

  // E-15: fill only, then nothing
  const full = { runner: 'claude', model: 'opus', timeout_seconds: 600 };
  reset({ pr: { version: 1, epic_reviewer: full, code_validator: { runner: 'claude', model: 'opus', timeout_seconds: 1500, required: false } } }, null);
  r = kg(['change', 'setup']);
  assert(r.out.includes(FILLED) && !r.out.includes('renamed the old') && jr(sj).pr.output_reviewer?.model === 'opus', 'E-15: a shared file with new names lacking output_reviewer: the fill line and the block', r.out);
  const bytes3 = readFileSync(sj, 'utf-8');
  r = kg(['change', 'setup']);
  assert(noRename(r.out) && readFileSync(sj, 'utf-8') === bytes3, 'E-15: a second run prints nothing and changes nothing', r.out);

  // E-13: a shared file that does not parse is left alone, and so is the local file
  reset('{ not json', { pr: { gate: { require_validation: true } } });
  const b13 = [readFileSync(sj, 'utf-8'), readFileSync(lp, 'utf-8')];
  r = kg(['change', 'setup']);
  assert(readFileSync(sj, 'utf-8') === b13[0] && readFileSync(lp, 'utf-8') === b13[1], 'E-13: setup writes neither file when the shared file does not parse', r.out + r.err);
  assert(/JSON|parse|Unexpected/i.test(r.out + r.err), 'E-13: and says why (today\'s message)', r.out + r.err);
  reset(old23, null);
  put(lp, '{ not json');
  kg(['change', 'setup']);
  assert(readFileSync(lp, 'utf-8') === '{ not json' && jr(sj).pr.steps === undefined, 'a local file that does not parse is left alone; the shared file is still renamed');
  rmSync(lp, { force: true });
} finally { repo.cleanup(); }

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
