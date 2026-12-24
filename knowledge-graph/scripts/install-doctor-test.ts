#!/usr/bin/env npx tsx
/**
 * install-doctor (dogfood 10, bead knowle-fe7z0tg): install and doctor tell the truth about what is behind.
 *   Part A (item 53): `kg setup-hooks --overwrite` and `kg setup-skills --overwrite` replace edited copies, in a project
 *           and in a linked worktree of it; the `kept` lines name the command that works for their target (R-1, R-2, E-1, E-2).
 *   Part B (item 54): `kg projects check` lists every known project with older, missing or edited KG files and writes
 *           nothing (R-3, E-3 to E-6).
 *   Part C (item 56): the `Database` line of `kg doctor` (size per chunk file; sparse files made with truncate)
 *           (R-7, E-8, E-13 doctor halves).
 * Every run uses a temp HOME and temp folders; nothing reads or writes ~/.knowledge-graph or the owner's daemon. No daemon.
 * Run: npx tsx scripts/install-doctor-test.ts
 */
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, truncateSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { TSX, CLI } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { contentVersion, formatInstallLine, INSTALLED_REL, REGISTRATIONS_TARGET } from '../src/artifacts.js';
import { KG_FORMAT } from '../src/version.js';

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
const envOf = (home: string): NodeJS.ProcessEnv => ({ ...ENV, HOME: home });
const kgWith = (env: NodeJS.ProcessEnv, cwd: string, ...args: string[]) => {
  const r = spawnSync(TSX, [CLI, ...args], { cwd, env, encoding: 'utf-8', timeout: 120_000 });
  return { code: r.status, text: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};
const kg = (cwd: string, ...args: string[]) => kgWith(ENV, cwd, ...args);
/** Every file under a folder with its modification time and size, to prove a command wrote nothing. */
function snapshot(dir: string, out: Record<string, string> = {}): Record<string, string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) snapshot(p, out); else out[p] = `${st.mtimeMs}:${st.size}`;
  }
  return out;
}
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

function partB(): void {
  console.error('\n📋 Part B: kg projects check (item 54)');
  const home = join(TMP, 'homeB');
  mkdirSync(home, { recursive: true });
  const env = envOf(home);
  const make = (name: string): string => {
    const dir = join(TMP, 'B', name);
    mkdirSync(dir, { recursive: true });
    const r = kgWith(env, dir, 'init');
    assert(r.code === 0, `setup: kg init in ${name}`, r.text.slice(-200));
    return dir;
  };
  const ok = make('ok');
  const behind = make('behind');
  const edited = make('edited');
  const newer = make('newer');
  const gone = make('gone');
  // behind: one skill is an old unedited copy (stale: the file equals what installed.json records), one hook is missing
  const oldSkill = '.claude/skills/kg-beads/SKILL.md';
  writeFileSync(join(behind, oldSkill), 'old\n');
  const rec = JSON.parse(read(join(behind, INSTALLED_REL)));
  rec.artifacts[oldSkill] = contentVersion('old\n');
  writeFileSync(join(behind, INSTALLED_REL), `${JSON.stringify(rec, null, 2)}\n`);
  rmSync(join(behind, '.claude', 'hooks', 'kg-nudge-plan-capture.sh'));
  // edited: the protocol rule differs from what was installed
  writeFileSync(join(edited, '.claude', 'rules', 'knowledge-graph.md'), '# my own rule\n');
  // newer: a higher format number
  const cfg = join(newer, '.knowledge-graph', 'config.json');
  const c = JSON.parse(read(cfg));
  c.kg_format = KG_FORMAT + 1;
  writeFileSync(cfg, JSON.stringify(c, null, 2));
  // gone: registered, then the folder is removed
  rmSync(gone, { recursive: true, force: true });

  const before = snapshot(home);
  for (const d of [ok, behind, edited, newer]) Object.assign(before, snapshot(d));
  const r = kgWith(env, TMP, 'projects', 'check');
  const lines = r.text.split('\n').filter(Boolean);
  const lineOf = (d: string): string[] => lines.filter((l) => l.includes(d));
  assert(r.code === 0, 'R-3: exit 0', `exit ${r.code}\n${r.text}`);
  assert(lineOf(behind).join() === `${behind}: 1 older, 1 missing: run kg init there`, 'R-3: the behind project has one line with its counts and command', lineOf(behind).join(' | '));
  assert(lineOf(edited).join() === `${edited}: 1 edited: kg init --overwrite there replaces your edits`, 'R-3: the edited-only project has one line naming kg init --overwrite', lineOf(edited).join(' | '));
  assert(lineOf(newer).join() === `${newer}: newer than this kg (format ${KG_FORMAT + 1}): not compared`, 'R-3/E-4: the newer project has its own line', lineOf(newer).join(' | '));
  assert(lineOf(ok).length === 0 && lineOf(gone).length === 0, 'R-3: an up-to-date project and a folder that is gone print no line of their own', lines.join(' | '));
  assert(lines[lines.length - 1] === '1 up to date, 2 behind, 1 newer, 1 not found', 'R-3: the summary line', lines.join(' | '));
  const after = snapshot(home);
  for (const d of [ok, behind, edited, newer]) Object.assign(after, snapshot(d));
  assert(JSON.stringify(before) === JSON.stringify(after), 'R-3: no file was written (every modification time and size, the registry too, is unchanged)');

  // E-6: no .claude/settings.json: the registrations target is missing and counted
  const home6 = join(TMP, 'homeB6');
  mkdirSync(home6, { recursive: true });
  const env6 = envOf(home6);
  const p6 = join(TMP, 'B6');
  mkdirSync(p6, { recursive: true });
  kgWith(env6, p6, 'init');
  rmSync(join(p6, '.claude', 'settings.json'));
  const r6 = kgWith(env6, TMP, 'projects', 'check');
  assert(r6.text.includes(`${p6}: 1 missing: run kg init there`) && r6.text.includes('0 up to date, 1 behind, 0 not found'), 'E-6: a project with no settings.json counts its registrations as missing', r6.text);

  // E-3: a folder on a disk that is not attached is counted as not found, never opened
  const home3 = join(TMP, 'homeB3');
  mkdirSync(join(home3, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(home3, '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects: { x: { id: 'x', path: '/Volumes/kg-no-such-disk-install-doctor/proj', name: 'x', last_accessed: '2026-12-01T00:00:00Z' } } }));
  const r3 = kgWith(envOf(home3), TMP, 'projects', 'check');
  assert(r3.code === 0 && r3.text.trim() === '0 up to date, 0 behind, 1 not found', 'E-3: a project on a disk that is not attached is counted as not found', r3.text);

  // E-5: a missing or unreadable list is an empty list
  const home5 = join(TMP, 'homeB5');
  mkdirSync(join(home5, '.knowledge-graph'), { recursive: true });
  const none = kgWith(envOf(home5), TMP, 'projects', 'check');
  assert(none.code === 0 && none.text.trim() === '0 up to date, 0 behind, 0 not found', 'E-5: no registry file', none.text);
  writeFileSync(join(home5, '.knowledge-graph', 'registry.json'), '{ not json');
  const bad = kgWith(envOf(home5), TMP, 'projects', 'check');
  assert(bad.code === 0 && bad.text.trim() === '0 up to date, 0 behind, 0 not found', 'E-5: an unreadable registry', bad.text);
  assert(kgWith(env, TMP, 'projects', 'check', 'extra').code === 2, 'a wrong argument exits 2');
}

function partC(): void {
  console.error('\n📋 Part C: the Database line of kg doctor (item 56)');
  const home = join(TMP, 'homeC');
  mkdirSync(home, { recursive: true });
  const env = envOf(home);
  const MB = 1024 * 1024;
  const strip = (t: string): string => t.replace(/\x1b\[[0-9;]*m/g, '');
  /** A temp project with a database file of `bytes` (sparse) and `chunks` chunk files; the doctor's Database line (or null). */
  let n = 0;
  const doctor = (bytes: number | null, chunks: number, ...extra: string[]): { mark: string; detail: string } | null => {
    const dir = join(TMP, 'C', `p${++n}`);
    mkdirSync(dir, { recursive: true });
    kgWith(env, dir, 'init');
    const kgDir = join(dir, '.knowledge-graph');
    if (bytes !== null) {
      mkdirSync(join(kgDir, 'data'), { recursive: true });
      writeFileSync(join(kgDir, 'data', 'knowledge'), '');
      truncateSync(join(kgDir, 'data', 'knowledge'), bytes);
    }
    mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
    for (let i = 0; i < chunks; i++) writeFileSync(join(kgDir, 'sync', 'chunks', `c${i}.json`), '{}');
    const r = kgWith(env, dir, 'doctor', ...extra);
    const m = /^\s*(\S) Database: (.*)$/m.exec(strip(r.text));
    return m ? { mark: m[1], detail: m[2] } : null;
  };
  const warnLine = /: run kg compact to give back unused space$/;
  const over = doctor(120 * MB, 100);
  assert(over?.mark === '!' && /^120 MB, 100 chunks \(about 1,229 KB a chunk\)/.test(over.detail) && warnLine.test(over.detail), 'R-7: 120 MB and 100 chunk files (over both limits): warn naming kg compact', JSON.stringify(over));
  const many = doctor(120 * MB, 1000);
  assert(many?.mark === '✓' && /^120 MB, 1,000 chunks \(about 123 KB a chunk\)$/.test(many.detail), 'R-7: 120 MB and 1,000 chunk files (at most 250 KB a chunk): ok', JSON.stringify(many));
  const small = doctor(5 * MB, 2);
  assert(small?.mark === '✓' && /^5 MB, 2 chunks \(about 2,560 KB a chunk\)$/.test(small.detail), 'R-7: 5 MB and 2 chunk files (under 100 MB): ok', JSON.stringify(small));
  const none = doctor(5 * MB, 0);
  assert(none?.mark === '✓' && /^5 MB, no chunk files$/.test(none.detail), 'R-7: no chunk files: ok, says so', JSON.stringify(none));
  assert(doctor(null, 3) === null, 'E-8: no database file: no Database line');
  assert(doctor(120 * MB, 100, '--storage', 'surreal') === null, 'E-13: SurrealDB: no Database line');
}

try {
  partA();
  partB();
  partC();
} finally {
  rmSync(TMP, { recursive: true, force: true });
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
