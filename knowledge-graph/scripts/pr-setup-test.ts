#!/usr/bin/env npx tsx
/**
 * `kg pr setup` (settings, --check; the skill copy went in U6) and the cut of `kg pr remove` (spec 4.2, tests 14.5 "setup").
 * A scratch repo with a temp HOME; setup-hooks.sh needs jq.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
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
    && /^ok: template set /m.test(c.out) && !/SKILL\.md/.test(c.out) && /^ok: Launcher claude: node \(user\)/m.test(c.out) && /^ok: Runner validate: claude: node -p /m.test(c.out), '--check prints one line per item', c.out);
  r = kg(['pr', 'templates', 'init']);
  c = check();
  assert(r.status === 0 && c.status === 1 && c.fails.some(l => l.includes('K1 template')), '--check fails when the template folder is untracked', c.out);
  gitc(root, 'add', '.knowledge-graph/pr-templates');
  gitc(root, 'commit', '-q', '-m', 'templates');
  c = check();
  assert(c.status === 0, '--check passes once the template folder is committed', c.out);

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
} finally { repo.cleanup(); }

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
