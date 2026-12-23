#!/usr/bin/env npx tsx
/**
 * install-doctor (dogfood 10, bead knowle-fe7z0tg): install and doctor tell the truth about what is behind.
 *   Part A (item 53): `kg setup-hooks --overwrite` and `kg setup-skills --overwrite` replace edited copies, in a project
 *           and in a linked worktree of it; the `kept` lines name the command that works for their target (R-1, R-2, E-1, E-2).
 * Every run uses a temp HOME and temp folders; nothing reads or writes ~/.knowledge-graph or the owner's daemon. No daemon.
 * Run: npx tsx scripts/install-doctor-test.ts
 */
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { TSX, CLI } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { formatInstallLine, REGISTRATIONS_TARGET } from '../src/artifacts.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'kg-install-doctor-')));
const HOME = join(TMP, 'home');
mkdirSync(HOME, { recursive: true });
const ENV: NodeJS.ProcessEnv = { ...process.env, HOME, KG_SESSIONS_DIR: join(TMP, 'sessions'), OLLAMA_URL: 'http://127.0.0.1:9' };
delete ENV.CLAUDE_PROJECT_DIR;
delete ENV.KG_HOME;
const kg = (cwd: string, ...args: string[]) => {
  const r = spawnSync(TSX, [CLI, ...args], { cwd, env: ENV, encoding: 'utf-8', timeout: 120_000 });
  return { code: r.status, text: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};
const read = (p: string): string => readFileSync(p, 'utf-8');

const HOOK = '.claude/hooks/kg-pr-gate.sh';
const SKILL = '.claude/skills/kg-work/SKILL.md';

function partA(): void {
  console.error('\n📋 Part A: setup-hooks and setup-skills --overwrite (item 53)');
  const proj = join(TMP, 'projA');
  mkdirSync(proj, { recursive: true });
  gitc(proj, 'init', '-q');
  const init = kg(proj, 'init');
  assert(init.code === 0, 'setup: kg init in a temp project', init.text.slice(-300));
  writeFileSync(join(proj, '.gitignore'), '.claude/worktrees/\n', { flag: 'a' });
  commitAll(proj, 'init');
  const shippedHook = read(join(proj, HOOK));
  const shippedSkill = read(join(proj, SKILL));
  const wt = join(proj, '.claude', 'worktrees', 'wt');
  gitc(proj, 'worktree', 'add', '-q', '-b', 'feat/wt', wt);

  for (const [label, dir] of [['project', proj], ['worktree', wt]] as const) {
    writeFileSync(join(dir, HOOK), `${shippedHook}# edited by a person\n`);
    writeFileSync(join(dir, SKILL), `${shippedSkill}\nedited by a person\n`);
    const hooksKept = kg(dir, 'setup-hooks');
    assert(hooksKept.code === 0 && hooksKept.text.includes(`kept: locally modified ${HOOK} (kg setup-hooks --overwrite replaces it)`), `R-1/R-2 ${label}: without the flag the hook stays edited and the line names kg setup-hooks --overwrite`, hooksKept.text.slice(-400));
    assert(read(join(dir, HOOK)).includes('# edited by a person'), `R-1 ${label}: the edited hook survives setup-hooks`);
    const skillsKept = kg(dir, 'setup-skills');
    assert(skillsKept.code === 0 && skillsKept.text.includes(`kept: locally modified ${SKILL} (kg setup-skills --overwrite replaces it)`), `R-1/R-2 ${label}: without the flag the skill stays edited and the line names kg setup-skills --overwrite`, skillsKept.text.slice(-400));
    assert(read(join(dir, SKILL)).includes('edited by a person'), `R-1 ${label}: the edited skill survives setup-skills`);
    const hooksOver = kg(dir, 'setup-hooks', '--overwrite');
    assert(hooksOver.code === 0 && read(join(dir, HOOK)) === shippedHook, `R-1 ${label}: setup-hooks --overwrite writes the shipped hook back`, hooksOver.text.slice(-400));
    assert(read(join(dir, SKILL)).includes('edited by a person'), `R-1 ${label}: setup-hooks --overwrite leaves the edited skill alone`);
    const skillsOver = kg(dir, 'setup-skills', '--overwrite');
    assert(skillsOver.code === 0 && read(join(dir, SKILL)) === shippedSkill, `R-1 ${label}: setup-skills --overwrite writes the shipped skill back`, skillsOver.text.slice(-400));
  }

  // E-1: --local keeps its own path; --overwrite there reaches the retired gate only.
  const local = kg(proj, 'setup-hooks', '--local', '--overwrite');
  assert(local.code === 0 && existsSync(join(proj, '.claude', 'settings.local.json')), 'E-1: setup-hooks --local --overwrite still registers in settings.local.json', local.text.slice(-300));

  // R-2: one line per target kind, from the formatter.
  const kept = (target: string): string => formatInstallLine({ action: 'kept', target });
  assert(kept('.claude/hooks/kg-lib.sh') === 'kept: locally modified .claude/hooks/kg-lib.sh (kg setup-hooks --overwrite replaces it)', 'R-2: a hook script names kg setup-hooks --overwrite', kept('.claude/hooks/kg-lib.sh'));
  assert(kept(REGISTRATIONS_TARGET) === `kept: locally modified ${REGISTRATIONS_TARGET} (kg setup-hooks --overwrite replaces it)`, 'R-2: the registrations target names kg setup-hooks --overwrite', kept(REGISTRATIONS_TARGET));
  assert(kept(SKILL) === `kept: locally modified ${SKILL} (kg setup-skills --overwrite replaces it)`, 'R-2: a skill names kg setup-skills --overwrite', kept(SKILL));
  assert(kept('.claude/rules/knowledge-graph.md') === 'kept: locally modified .claude/rules/knowledge-graph.md (kg init --overwrite replaces it)', 'R-2: the protocol rule names kg init --overwrite', kept('.claude/rules/knowledge-graph.md'));
  // E-2: a retired gate script is deleted by the hooks command.
  assert(kept('.claude/hooks/kg-mark-consulted.sh') === 'kept: locally modified .claude/hooks/kg-mark-consulted.sh (kg setup-hooks --overwrite deletes it)', 'E-2: a retired gate script says kg setup-hooks --overwrite deletes it', kept('.claude/hooks/kg-mark-consulted.sh'));
  const help = kg(proj, '--help').text;
  assert(/setup-hooks \[--local\] \[--overwrite\]/.test(help) && /setup-skills \[--overwrite\]/.test(help), 'R-2: --help lists --overwrite for setup-hooks and setup-skills', help.split('\n').filter((l) => l.includes('setup-')).join(' | '));
  assert(/--overwrite .*kg init.*kg setup-hooks.*kg setup-skills/.test(help), 'R-2: the --overwrite option line names the three commands', help.split('\n').filter((l) => l.includes('--overwrite')).join(' | '));
}

try {
  partA();
} finally {
  rmSync(TMP, { recursive: true, force: true });
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
