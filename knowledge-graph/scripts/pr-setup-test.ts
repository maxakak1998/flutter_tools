#!/usr/bin/env npx tsx
/**
 * `kg pr setup` (skill copy, --check) and `kg pr remove [--purge]` (spec 4.2, tests 14.5 "setup").
 * A scratch repo; HOME is a temp folder holding a fake kg-pr-flow skill; setup-hooks.sh needs jq.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeRepo, commitAll, gitc, GIT_ENV } from './fixtures/pr-git.js';
import { TSX, CLI } from './fixtures/pr-fixture.js';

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
const skillSrc = join(home, '.knowledge-graph', 'skills', 'kg-pr-flow', 'SKILL.md');
mkdirSync(join(home, '.knowledge-graph', 'skills', 'kg-pr-flow'), { recursive: true });
writeFileSync(skillSrc, '---\nname: kg-pr-flow\ndescription: test copy\n---\nWrite the packet.\n');
writeFileSync(join(home, '.knowledge-graph', 'knowledge.json'), JSON.stringify({ agents: { launchers: { claude: ['node'] } } }));
const env = { ...process.env, ...GIT_ENV, HOME: home, KG_SETTINGS: '', CLAUDE_CODE_SESSION_ID: '', CLAUDE_PROJECT_DIR: '' };
const kg = (args: string[]) => {
  const r = spawnSync(TSX, [CLI, ...args], { cwd: root, env, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
};
const skillDst = join(root, '.claude', 'skills', 'kg-pr-flow', 'SKILL.md');
const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf-8') : null);
const watched = [join(kgDir, 'settings.json'), join(root, '.gitignore'), skillDst];
const check = () => { const r = kg(['pr', 'setup', '--check']); return { ...r, fails: r.out.split('\n').filter(l => l.startsWith('FAIL: ')) }; };

try {
  console.error('\n📋 setup writes config and skill (task C2)');
  let r = kg(['pr', 'setup']);
  assert(r.status === 0, 'setup: exit 0', r.err);
  assert(JSON.parse(readFileSync(join(kgDir, 'settings.json'), 'utf-8')).pr?.version === 1, 'setup writes the pr section');
  assert(read(skillDst) === read(skillSrc), 'setup copies the kg-pr-flow skill to .claude/skills/kg-pr-flow/SKILL.md');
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
    && /^ok: template set /m.test(c.out) && /^ok: .*SKILL\.md is current/m.test(c.out) && /^ok: Launcher claude: node \(user\)/m.test(c.out) && /^ok: Runner validate: claude: node -p /m.test(c.out), '--check prints one line per item', c.out);
  writeFileSync(skillDst, `${read(skillDst)}edited\n`);
  c = check();
  assert(c.status === 1 && c.fails.some(l => l.includes('SKILL.md differs')), '--check fails after the skill is edited', c.out);
  assert(c.fails.some(l => l.includes('.bak')), 'LOW-6: --check\'s fix line says the local edits are kept as .bak', c.out);
  const edited = read(skillDst);
  r = kg(['pr', 'setup']);
  assert(check().status === 0, 'setup brings the edited skill back to its source');
  assert(read(`${skillDst}.bak`) === edited && r.out.includes('SKILL.md.bak'), 'LOW-6: setup keeps the edited skill as SKILL.md.bak and names the overwrite', r.out);
  r = kg(['pr', 'templates', 'init']);
  c = check();
  assert(r.status === 0 && c.status === 1 && c.fails.some(l => l.includes('K1 template')), '--check fails when the template folder is untracked', c.out);
  gitc(root, 'add', '.knowledge-graph/pr-templates');
  gitc(root, 'commit', '-q', '-m', 'templates');
  c = check();
  assert(c.status === 0, '--check passes once the template folder is committed', c.out);

  console.error('\n📋 remove (task C2)');
  mkdirSync(join(kgDir, 'state', 'pr', 'x'), { recursive: true });
  writeFileSync(join(kgDir, 'state', 'pr', 'x', 'packet.json'), '{}');
  r = kg(['pr', 'remove']);
  assert(r.status === 0 && !existsSync(join(root, '.claude', 'skills', 'kg-pr-flow')), 'remove deletes the skill folder', r.err);
  assert(JSON.parse(readFileSync(join(kgDir, 'settings.json'), 'utf-8')).pr !== undefined && existsSync(join(kgDir, 'pr-templates')) && existsSync(join(kgDir, 'state', 'pr', 'x')), 'remove keeps the settings, the templates and the packets');
  writeFileSync(join(kgDir, 'settings.local.json'), JSON.stringify({ pr: { evidence: { tail_lines: 5 } }, other: 1 }));
  r = kg(['pr', 'remove', '--purge']);
  const local = JSON.parse(readFileSync(join(kgDir, 'settings.local.json'), 'utf-8'));
  assert(r.status === 0 && JSON.parse(readFileSync(join(kgDir, 'settings.json'), 'utf-8')).pr === undefined && local.pr === undefined && local.other === 1, '--purge drops the pr sections and keeps other keys', r.err);
  assert(!existsSync(join(kgDir, 'pr-templates')) && !existsSync(join(kgDir, 'state', 'pr')), '--purge removes the templates and the packets');

  console.error('\n📋 no installed skill on this machine (sub-project 5, task B3)');
  rmSync(skillSrc);
  r = kg(['pr', 'setup']);
  assert(r.status === 0 && r.out.includes('info: the kg-pr-flow skill is not in ~/.knowledge-graph/skills') && !existsSync(skillDst), 'no skill source: setup names the fix and copies nothing', r.out);
  c = check();
  assert(/^FAIL: skill kg-pr-flow is not in /m.test(c.out), '--check: a FAIL line now that the skill ships with the KG', c.out);
} finally { repo.cleanup(); }

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
