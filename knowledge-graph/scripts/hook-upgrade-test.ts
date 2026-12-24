#!/usr/bin/env npx tsx
/**
 * hook-upgrade-test: a project with an older hook set reaches the current one with one install (Epic knowle-jmkfenu, R-17).
 * The older sets are setup-hooks.sh frozen at c6e8854 (the first shared install) and 3865837 (before the hook reduction).
 * Part installer: the installer itself, against the current set and against a small changed set that retires a script,
 * retires one registration of a script that stays, and adds a registration.
 * Part local: an older `kg setup-hooks --local` project, brought up by the current generator and by the installer.
 * Part upgrade (EV-2): the real `kg init` and `kg setup-hooks --local` on both old sets, in the shared and the --local form.
 * Part remove: `kg remove-hooks` on an old and on an upgraded project.
 * Run: npm run build && npx tsx scripts/hook-upgrade-test.ts [installer|local|upgrade|remove]. Needs bash + jq + git.
 */
import { execFileSync, spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import * as A from '../src/artifacts.js';
import { writeExe } from './fixtures/exe.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SETS = join(ROOT, 'scripts', 'fixtures', 'hook-sets');
let passed = 0; let failed = 0;
function assert(c: boolean, name: string, detail?: string): void {
  if (c) { console.error(`  ok   ${name}`); passed++; } else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}
const tmps: string[] = [];
function tmp(p: string): string { const d = mkdtempSync(join(tmpdir(), p)); tmps.push(d); return d; }

/** An artifacts folder whose only entry is the hooks entry, with `script` as its generator. */
function artifacts(script: string): string {
  const d = tmp('kg-hu-set-');
  mkdirSync(join(d, 'scripts'));
  writeFileSync(join(d, 'scripts', 'setup-hooks.sh'), script);
  writeFileSync(join(d, 'artifacts.json'), JSON.stringify({ artifacts: [{ kind: 'hooks', source: 'scripts/setup-hooks.sh', target: '.claude/hooks/' }] }));
  return d;
}
const frozen = (commit: string): string => readFileSync(join(SETS, `setup-hooks-${commit}.sh`), 'utf-8');

/**
 * 3865837 without kg-mark-tool-used.sh, with the helper reminder moved from SubagentStop to SubagentStart. A set that ships ships
 * nothing this build retires: no kg-shell-start.sh, and one `Agent|Task` registration (hook-dead-chain R-13).
 */
function changedSet(): string {
  const lines = frozen('3865837').split('\n');
  const gone = ['kg-mark-tool-used.sh', 'kg-shell-start.sh'];
  for (const name of gone) {
    const from = lines.findIndex((l) => l.startsWith(`cat > "$HOOKS_DIR/${name}"`));
    lines.splice(from, lines.indexOf('HOOKEOF', from) - from + 1);
  }
  return lines
    .filter((l) => !(l.startsWith('add_hook ') && (gone.some((n) => l.includes(n)) || l.startsWith('add_hook "PostToolUse" "Task"') || (l.startsWith('add_hook "SessionStart"') && l.includes('kg-session-end-cleanup.sh')))))
    .map((l) => l.startsWith('add_hook "PostToolUse" "Agent"') ? l.replace('"Agent"', '"Agent|Task"') : l)
    .map((l) => l.startsWith('add_hook "SubagentStop"') && l.includes('kg-nudge-subagent-learning.sh') ? l.replace('"SubagentStop"', '"SubagentStart"') : l)
    .join('\n');
}

const settingsOf = (root: string) => JSON.parse(readFileSync(join(root, A.SHARED_SETTINGS_REL), 'utf-8'));
const triplesOf = (root: string) => A.registrationsVersion(A.kgTriples(settingsOf(root)));
const shippedVersion = (dir: string) => A.shippedTargets(dir).find((t) => t.kind === 'registrations')!.version;
const allOk = (root: string, dir: string) => A.inspectProject(root, dir).targets.every((t) => t.state === 'ok');
const hookFile = (root: string, name: string) => join(root, '.claude', 'hooks', name);

/** An untouched project of `commit`, then `edit` on its shared settings. */
function oldProject(commit: string, edit?: (s: any) => void): string {
  const root = tmp('kg-hu-proj-');
  A.installArtifacts(root, { dir: artifacts(frozen(commit)) });
  if (edit) {
    const s = settingsOf(root);
    edit(s);
    writeFileSync(join(root, A.SHARED_SETTINGS_REL), `${JSON.stringify(s, null, 2)}\n`);
  }
  return root;
}
const hookObject = (s: any, event: string, script: string) =>
  (s.hooks[event] ?? []).flatMap((e: any) => e.hooks).find((h: any) => h.command.includes(script));

function upgrade(commit: string, dir: string, label: string): string {
  const root = oldProject(commit, (s) => { hookObject(s, 'PostToolUse', 'kg-activity-tracker.sh').timeout = 77; });
  const r = A.installArtifacts(root, { dir });
  const out = r.lines.map(A.formatInstallLine);
  assert(!out.some((l) => l.startsWith(`kept: locally modified ${A.REGISTRATIONS_TARGET}`)), `${label}: the registrations are not read as a person's edit`, out.filter((l) => l.includes('settings.json')).join(' | '));
  assert(triplesOf(root) === shippedVersion(dir), `${label}: the registrations equal those of the new set`, `${A.kgTriples(settingsOf(root)).length} left`);
  assert(allOk(root, dir), `${label}: every target is ok`);
  assert(hookObject(settingsOf(root), 'PostToolUse', 'kg-activity-tracker.sh')?.timeout === 77, `${label}: a changed time limit on a registration that stays is kept`);
  const again = A.installArtifacts(root, { dir });
  assert(!again.changed, `${label}: a second run changes nothing`, again.lines.filter((l) => l.action !== 'unchanged').map(A.formatInstallLine).join(' | '));
  return root;
}

function partInstaller(): void {
  console.error('\n[Part installer] older hook sets, current and changed set');
  const current = artifacts(readFileSync(join(ROOT, 'scripts', 'setup-hooks.sh'), 'utf-8'));
  for (const c of ['c6e8854', '3865837']) upgrade(c, current, `${c} -> current`);

  // The changed set is built from an old set, so the lists keep only what that set no longer generates (the real ones
  // also name hooks it still ships); on an installer without these lists nothing is added to them.
  const stillShipped = (name: string): boolean => changedSet().includes(`cat > "$HOOKS_DIR/${name}"`);
  const scripts: string[] = (A as any).RETIRED_HOOK_SCRIPTS ?? [];
  scripts.splice(0, Infinity, ...scripts.filter((n) => !stillShipped(n)), 'kg-mark-tool-used.sh');
  (A as any).RETIRED_HOOK_REGISTRATIONS?.push({ event: 'SubagentStop', matcher: '', script: 'kg-nudge-subagent-learning.sh' });
  (A as any).RETIRED_KG_COMMANDS?.splice(0);
  const changed = artifacts(changedSet());
  for (const c of ['c6e8854', '3865837']) {
    const root = upgrade(c, changed, `${c} -> changed`);
    assert(!existsSync(hookFile(root, 'kg-mark-tool-used.sh')), `${c} -> changed: the unedited retired script is deleted`);
    assert(hookObject(settingsOf(root), 'SubagentStart', 'kg-nudge-subagent-learning.sh') !== undefined, `${c} -> changed: the new registration is added`);
  }

  // A registration that is no longer used goes even with a person's time limit; an edited retired script stays on disk.
  const root = oldProject('3865837', (s) => { hookObject(s, 'SubagentStop', 'kg-nudge-subagent-learning.sh').timeout = 9; });
  writeFileSync(hookFile(root, 'kg-mark-tool-used.sh'), '#!/bin/bash\n# edited by a person\n');
  const out = A.installArtifacts(root, { dir: changed }).lines.map(A.formatInstallLine);
  assert(hookObject(settingsOf(root), 'SubagentStop', 'kg-nudge-subagent-learning.sh') === undefined, 'a retired registration with a changed time limit goes');
  assert(existsSync(hookFile(root, 'kg-mark-tool-used.sh')) && out.includes('kept: locally modified .claude/hooks/kg-mark-tool-used.sh (kg setup-hooks --overwrite deletes it)'), 'an edited retired script stays and is named', out.join(' | '));
  assert(triplesOf(root) === shippedVersion(changed), 'and no KG registration runs it');

  // A project whose person removed a shipped registration stays theirs: judged before retiring, kept.
  const mine = oldProject('3865837', (s) => { delete s.hooks.UserPromptSubmit; });
  const kept = A.installArtifacts(mine, { dir: changed }).lines.map(A.formatInstallLine);
  assert(kept.some((l) => l.startsWith(`kept: locally modified ${A.REGISTRATIONS_TARGET}`)), "registrations a person edited are kept", kept.join(' | '));

  // In an edited project nothing adds the new hooks, so a hook that has a replacement stays with its script.
  const own = oldProject('3865837', (s) => { delete s.hooks.UserPromptSubmit; });
  const before = A.kgTriples(settingsOf(own));
  A.installArtifacts(own, { dir: current });
  const gone = before.filter((x) => /goal (bind|on-)|session audit|kg-mark-domains-checked|kg-require-|kg-source-category|kg-entity-|kg-tag-actor|kg-sync-conflict/.test(x.command) && !A.kgTriples(settingsOf(own)).some((y) => y.event === x.event && y.matcher === x.matcher && y.command === x.command));
  assert(gone.length === 0 && ['kg-mark-domains-checked.sh', 'kg-require-domain-check.sh', 'kg-require-validate-evidence.sh'].every((n) => existsSync(hookFile(own, n))), 'edited registrations: a hook with a replacement stays, script included', gone.map((x) => `${x.matcher} ${x.command}`).join(' | '));
}

/** `kg setup-hooks --local` of one set: its generator run in the project, which writes settings.local.json. */
const runLocal = (script: string, root: string): void => { execFileSync('bash', [join(artifacts(script), 'scripts', 'setup-hooks.sh')], { cwd: root, stdio: 'pipe' }); };
const localTriples = (root: string) => A.kgTriples(JSON.parse(readFileSync(join(root, A.LOCAL_SETTINGS_REL), 'utf-8')));

function partLocal(): void {
  console.error('\n[Part local] older --local projects');
  const script = readFileSync(join(ROOT, 'scripts', 'setup-hooks.sh'), 'utf-8');
  const fresh = tmp('kg-hu-fresh-');
  runLocal(script, fresh);
  const want = A.registrationsVersion(localTriples(fresh));
  const current = artifacts(script);
  for (const c of ['c6e8854', '3865837']) {
    const root = tmp('kg-hu-local-');
    runLocal(frozen(c), root);
    runLocal(script, root);
    const extra = localTriples(root).filter((x) => !localTriples(fresh).some((y) => y.event === x.event && y.matcher === x.matcher && y.command === x.command));
    assert(A.registrationsVersion(localTriples(root)) === want, `${c} --local: the generator leaves the registrations of a new install`, extra.map((x) => `${x.event} ${x.matcher} ${x.command}`).join(' | '));

    const moved = tmp('kg-hu-moved-');
    runLocal(frozen(c), moved);
    A.installArtifacts(moved, { dir: current });
    assert(triplesOf(moved) === shippedVersion(current) && localTriples(moved).length === 0, `${c} --local: the installer moves nothing retired into the shared file`, A.kgTriples(settingsOf(moved)).map((x) => x.command).filter((cmd) => /goal (bind|on-)|session audit/.test(cmd)).join(' | '));
  }
}

// ---------------------------------------------------------------- the real commands (EV-2)
const CLI = join(ROOT, 'dist', 'cli.js');
const MINE = 'kg-mine.sh';
const MINE_BODY = '#!/bin/bash\n# a person wrote this\nexit 0\n';
const EDITED = 'kg-mark-tool-used.sh';
const EDITED_BODY = '#!/bin/bash\n# edited by a person\nexit 0\n';
const OLD = ['c6e8854', '3865837'];
type Form = 'shared' | 'local';

function run(cmd: string, args: string[], cwd: string): { code: number | null; out: string } {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith('CLAUDE') && k !== 'KG_ARTIFACTS_DIR') env[k] = v;
  const home = tmp('kg-hu-home-');
  const r = spawnSync(cmd, args, { cwd, env: { ...env, PWD: cwd, HOME: home, KG_SESSIONS_DIR: join(home, 'sessions') }, encoding: 'utf-8' });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.replace(/\x1b\[[0-9;]*m/g, '') };
}
const kg = (args: string[], cwd: string) => run(process.execPath, [CLI, ...args], cwd);
function must(r: { code: number | null; out: string }, what: string): string {
  if (r.code !== 0) throw new Error(`${what} failed (${r.code}): ${r.out.slice(-600)}`);
  return r.out;
}

function kgProject(): string {
  const root = realpathSync(tmp('kg-hu-kg-'));
  must(run('git', ['init', '-q'], root), 'git init');
  mkdirSync(join(root, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(root, '.knowledge-graph', 'config.json'), `${JSON.stringify({ version: 1, kg_format: 1, project_id: 'hu', project_name: 'hu' })}\n`);
  return root;
}
const fileOf = (root: string, form: Form) => join(root, form === 'shared' ? A.SHARED_SETTINGS_REL : A.LOCAL_SETTINGS_REL);
const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf-8'));
const writeJson = (p: string, v: unknown) => writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`);

/** A project as an old kg left it: shared = installed by the installer, --local = the frozen script alone (no installed.json). */
function oldInstall(commit: string, form: Form): string {
  const root = kgProject();
  if (form === 'shared') A.installArtifacts(root, { dir: artifacts(frozen(commit)) });
  else must(run('bash', [join(SETS, `setup-hooks-${commit}.sh`)], root), `frozen setup of ${commit}`);
  return root;
}

const mineCommand = (form: Form) => `${form === 'shared' ? '"$CLAUDE_PROJECT_DIR"/' : ''}.claude/hooks/${MINE}`;
const OTHER = './scripts/mine.sh';
/** A person's own hooks: a script named kg-*.sh and a hook that is not the KG's. */
function addPersonHooks(root: string, form: Form): void {
  writeExe(hookFile(root, MINE), MINE_BODY);
  const s = readJson(fileOf(root, form));
  (s.hooks.Notification ??= []).push({ matcher: '', hooks: [{ type: 'command', command: mineCommand(form), timeout: 5 }, { type: 'command', command: OTHER }] });
  writeJson(fileOf(root, form), s);
}

function allRegs(root: string): { event: string; matcher: string; command: string; hook: any }[] {
  const out: { event: string; matcher: string; command: string; hook: any }[] = [];
  for (const form of ['shared', 'local'] as const) {
    if (!existsSync(fileOf(root, form))) continue;
    for (const [event, entries] of Object.entries((readJson(fileOf(root, form)).hooks ?? {}) as Record<string, any[]>)) {
      for (const e of entries) for (const h of e.hooks) out.push({ event, matcher: e.matcher ?? '', command: h.command, hook: h });
    }
  }
  return out;
}
/** The KG registrations of both settings files, without the person's own. */
const kgLines = (root: string): string[] => allRegs(root)
  .filter((r) => A.isKgCommand(r.command) && !r.command.includes(MINE))
  .map((r) => `${r.event} [${r.matcher}] ${r.command}`).sort();
const hookNames = (root: string): string[] => (existsSync(join(root, '.claude', 'hooks')) ? readdirSync(join(root, '.claude', 'hooks')).sort() : []);

function snapshot(root: string): string {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const e of readdirSync(join(root, rel)).sort()) {
      const r = `${rel}/${e}`;
      if (statSync(join(root, r)).isDirectory()) walk(r); else out.push(`${r} ${A.contentVersion(readFileSync(join(root, r), 'utf-8'))}`);
    }
  };
  if (existsSync(join(root, '.claude'))) walk('.claude');
  const installed = join(root, A.INSTALLED_REL);
  if (existsSync(installed)) out.push(`installed.json ${A.contentVersion(readFileSync(installed, 'utf-8'))}`);
  return out.join('\n');
}

/** The scripts the measurement record keeps. */
function keptScripts(): string[] {
  const record = readFileSync(join(ROOT, 'docs', 'superpowers', 'specs', '2026-12-24-hook-dead-chain-measurements.md'), 'utf-8');
  return [...(/^Scripts \(\d+\):(.*)$/m.exec(record)?.[1] ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1]);
}

function partUpgrade(): void {
  const init = ['init']; const local = ['setup-hooks', '--local'];
  const fresh = new Map<string, string>();
  const newInstall = (cmd: string[]): string => {
    const key = cmd.join(' ');
    if (!fresh.has(key)) { const p = kgProject(); must(kg(cmd, p), `kg ${key}`); fresh.set(key, p); }
    return fresh.get(key)!;
  };
  const cases: [Form, string[]][] = [['shared', init], ['local', init], ['local', local]];
  for (const c of OLD) for (const [form, cmd] of cases) {
    const label = `${c} ${form}, kg ${cmd.join(' ')}`;
    console.error(`\n[Part upgrade] ${label}`);
    const root = oldInstall(c, form);
    if (form === 'local') assert(!existsSync(join(root, A.INSTALLED_REL)), 'the old --local project has no installed.json');
    addPersonHooks(root, form);
    writeFileSync(hookFile(root, EDITED), EDITED_BODY);
    const s = readJson(fileOf(root, form));
    hookObject(s, 'PostToolUse', 'kg-activity-tracker.sh').timeout = 77;
    hookObject(s, 'PostToolUse', EDITED).timeout = 9;
    writeJson(fileOf(root, form), s);

    const out = must(kg(cmd, root), label);
    const want = kgLines(newInstall(cmd));
    const got = kgLines(root);
    const extra = got.filter((x) => !want.includes(x)); const missing = want.filter((x) => !got.includes(x));
    assert(got.join('\n') === want.join('\n'), 'the KG registrations equal those of a new install', `${got.length} against ${want.length}; extra: ${extra.join('; ')} | missing: ${missing.join('; ')}`);

    const scripts = hookNames(root).filter((f) => f !== MINE && f !== EDITED);
    const shipped = hookNames(newInstall(cmd));
    assert(scripts.join() === shipped.join(), 'the hook scripts are those of a new install', `extra: ${scripts.filter((x) => !shipped.includes(x)).join(' ')} | missing: ${shipped.filter((x) => !scripts.includes(x)).join(' ')}`);
    const kept = keptScripts();
    assert(kept.length === 9 && scripts.every((f) => kept.includes(f)), 'no unedited retired script is left', scripts.filter((f) => !kept.includes(f)).join(' '));

    assert(existsSync(hookFile(root, EDITED)) && readFileSync(hookFile(root, EDITED), 'utf-8') === EDITED_BODY, 'the edited retired script stays byte-equal');
    assert(out.includes(`kept: locally modified .claude/hooks/${EDITED}`), 'and the installer names it', out.split('\n').filter((l) => l.includes(EDITED)).join(' | ') || 'no line names it');
    assert(!allRegs(root).some((r) => r.command.includes(EDITED)), 'and no registration runs it (its changed time limit does not keep it)');

    assert(readFileSync(hookFile(root, MINE), 'utf-8') === MINE_BODY, `the person's ${MINE} is unchanged`);
    const mine = allRegs(root).filter((r) => r.command.includes(MINE));
    assert(mine.length === 1 && mine[0].event === 'Notification' && mine[0].hook.timeout === 5, `and its registration is kept once, with its time limit`, JSON.stringify(mine));
    const other = allRegs(root).filter((r) => r.command === OTHER);
    assert(other.length === 1 && other[0].event === 'Notification', "the person's non-KG hook is kept once", JSON.stringify(other));
    const tracker = allRegs(root).find((r) => r.event === 'PostToolUse' && r.command.includes('kg-activity-tracker.sh'));
    assert(tracker?.hook.timeout === 77, 'a time limit on a registration that stays is kept', JSON.stringify(tracker?.hook));

    const before = snapshot(root);
    must(kg(cmd, root), `second ${label}`);
    const after = snapshot(root);
    assert(after === before, 'a second run leaves .claude/ and installed.json byte-equal', after.split('\n').filter((l) => !before.includes(l)).join(' | '));
  }

  // `--local` on a project whose hooks are shared: the committed file and the scripts it runs stay, so nobody loses a guard.
  for (const c of OLD) {
    console.error(`\n[Part upgrade] ${c} shared, kg setup-hooks --local, then kg init`);
    const root = oldInstall(c, 'shared');
    const shared = readFileSync(fileOf(root, 'shared'), 'utf-8');
    must(kg(local, root), 'kg setup-hooks --local');
    assert(readFileSync(fileOf(root, 'shared'), 'utf-8') === shared, 'the shared settings file is unchanged');
    const gone = allRegs(root).map((r) => /\.claude\/hooks\/(kg-[a-z-]+\.sh)/.exec(r.command)?.[1]).filter((n) => n && !existsSync(hookFile(root, n)));
    assert(gone.length === 0, 'every script a registration names is there', [...new Set(gone)].join(' '));
    must(kg(init, root), 'kg init');
    assert(kgLines(root).join('\n') === kgLines(newInstall(init)).join('\n'), 'then kg init brings it to the registrations of a new install', kgLines(root).join(' | '));
  }

  console.error('\n[Part upgrade] a kg with a lower format');
  const root = oldInstall('3865837', 'shared');
  must(kg(init, root), 'kg init');
  const cfg = join(root, '.knowledge-graph', 'config.json');
  const json = readJson(cfg);
  writeJson(cfg, { ...json, kg_format: json.kg_format + 1 });   // the project is now newer than this kg
  const config = readFileSync(cfg, 'utf-8');
  const before = snapshot(root);
  for (const cmd of [init, ['setup-hooks'], local]) {
    const r = kg(cmd, root);
    assert(r.code !== 0 && snapshot(root) === before && readFileSync(cfg, 'utf-8') === config, `kg ${cmd.join(' ')} refuses and changes no file`, `exit ${r.code}: ${r.out.slice(-200)}`);
  }
}

function partRemove(): void {
  const cases: [string, Form, boolean][] = OLD.flatMap((c) => (['shared', 'local'] as const).flatMap((f) => [[c, f, false], [c, f, true]] as [string, Form, boolean][]));
  for (const [c, form, upgraded] of cases) {
    console.error(`\n[Part remove] ${c} ${form}, ${upgraded ? 'upgraded' : 'old'}`);
    const root = oldInstall(c, form);
    addPersonHooks(root, form);
    if (upgraded) {
      must(kg(form === 'shared' ? ['init'] : ['setup-hooks', '--local'], root), 'upgrade');
      // The end state has this script; a build that does not generate it yet gets it by hand.
      writeFileSync(hookFile(root, 'kg-tool-guard.sh'), '#!/bin/bash\nexit 0\n');
    }
    const r = kg(['remove-hooks'], root);
    assert(r.code === 0, 'kg remove-hooks succeeds', r.out.slice(-400));
    assert(kgLines(root).length === 0, 'no KG registration is left', kgLines(root).join(' | '));
    const left = hookNames(root).filter((f) => f !== MINE);
    assert(left.length === 0, 'no KG hook script is left', left.join(' '));
    assert(existsSync(hookFile(root, MINE)) && readFileSync(hookFile(root, MINE), 'utf-8') === MINE_BODY, `the person's ${MINE} file stays`);
    assert(allRegs(root).some((x) => x.command === OTHER), "the person's non-KG hook stays");
  }
}

const part = process.argv[2];
try {
  if (!part || part === 'local') partLocal();
  if (!part || part === 'upgrade') partUpgrade();
  if (!part || part === 'remove') partRemove();
  // last: it replaces the retired lists in this process
  if (!part || part === 'installer') partInstaller();
} finally {
  for (const d of tmps) rmSync(d, { recursive: true, force: true });
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 && passed > 0 ? 0 : 1);
