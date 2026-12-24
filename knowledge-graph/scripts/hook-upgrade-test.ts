#!/usr/bin/env npx tsx
/**
 * hook-upgrade-test: a project with an older hook set reaches the current one with one install (Epic knowle-jmkfenu, R-17).
 * The older sets are setup-hooks.sh frozen at c6e8854 (the first shared install) and 3865837 (before the hook reduction).
 * Part installer: the installer itself, against the current set and against a small changed set that retires a script,
 * retires one registration of a script that stays, and adds a registration.
 * Part local: an older `kg setup-hooks --local` project, brought up by the current generator and by the installer.
 * Run: npx tsx scripts/hook-upgrade-test.ts [installer|local]. Needs bash + jq.
 */
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import * as A from '../src/artifacts.js';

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

const part = process.argv[2];
try {
  if (!part || part === 'local') partLocal();
  if (!part || part === 'installer') partInstaller();
} finally {
  for (const d of tmps) rmSync(d, { recursive: true, force: true });
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 && passed > 0 ? 0 : 1);
