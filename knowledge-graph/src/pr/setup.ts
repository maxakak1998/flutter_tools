/**
 * `kg pr setup` (spec 4.2), step 1 only in sub-project 2: write the shared `pr`
 * section when the shared file has none, and add `.knowledge-graph/settings.local.json`
 * to `.gitignore` through ensureGitignoreEntries. No local file is created.
 * Sub-project 3: the skill copy (step 2), and --check (kg pr remove was cut in U5a).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, relative } from 'path';
import { homedir } from 'os';
import { ensureGitignoreEntries } from '../project.js';
import { readInstalled } from '../artifacts.js';
import { PR_DEFAULTS } from './config.js';
import { git } from './diff-hash.js';
import { launcherReport } from './runner.js';
import { loadSettings, getSetting, type LoadedSettings } from './settings.js';
import { activeTemplateSet } from './templates.js';
import { fullTemplateCheck } from './lint.js';

export interface SetupResult { settingsPath: string; wroteSection: boolean; removedDisabled: boolean }

export function setupSettings(projectRoot: string): SetupResult {
  const settingsPath = join(projectRoot, '.knowledge-graph', 'settings.json');
  let obj: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    const parsed: unknown = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error(`${settingsPath} is not a JSON object`);
    obj = parsed as Record<string, unknown>;
  }
  let wroteSection = false;
  let removedDisabled = false;
  if (!(typeof obj.pr === 'object' && obj.pr !== null)) {
    obj.pr = JSON.parse(JSON.stringify(PR_DEFAULTS));
    writeFileSync(settingsPath, `${JSON.stringify(obj, null, 2)}\n`);
    wroteSection = true;
  } else if ((obj.pr as Record<string, unknown>).enabled === false) {
    // a disabled section counts as missing (settings.adopted): repair it instead of leaving a dead end
    delete (obj.pr as Record<string, unknown>).enabled;
    writeFileSync(settingsPath, `${JSON.stringify(obj, null, 2)}\n`);
    removedDisabled = true;
  }
  ensureGitignoreEntries(projectRoot);
  return { settingsPath, wroteSection, removedDisabled };
}

/** The work skill whose install marks a project as one that runs the new kg init (U5a [H1]). */
export const WORK_SKILL_TARGET = '.claude/skills/kg-work/SKILL.md';

/**
 * Flow required: installed.json records the kg-work skill, i.e. a kg init of the work-loop kg ran here.
 * Everything new that blocks is conditioned on this, so a project that never ran that kg init changes nothing.
 */
export function flowRequired(projectDir: string): boolean {
  return WORK_SKILL_TARGET in readInstalled(projectDir);
}

export const SKILL_NAME = 'kg-pr-flow';
export const GATE_HOOK_REL = '.claude/hooks/kg-pr-gate.sh';
const LOCAL_SETTINGS_REL = '.knowledge-graph/settings.local.json';

/** Where the installer puts the skill (team-readiness 7.1). */
export function skillSource(home = homedir()): string { return join(home, '.knowledge-graph', 'skills', SKILL_NAME, 'SKILL.md'); }
/** Flat: the only layout Claude Code discovers (spec 4.2 step 2). */
export function skillTarget(projectRoot: string): string { return join(projectRoot, '.claude', 'skills', SKILL_NAME, 'SKILL.md'); }

/** Step 2: copy the skill installed with the KG (skills/kg-pr-flow/SKILL.md in the KG source; install.sh copies it to ~/.knowledge-graph/skills). */
export function setupSkill(projectRoot: string, home = homedir()): 'copied' | 'replaced' | 'current' | 'no-source' {
  const src = skillSource(home);
  if (!existsSync(src)) return 'no-source';
  const dst = skillTarget(projectRoot);
  const text = readFileSync(src, 'utf-8');
  const had = existsSync(dst);
  if (had && readFileSync(dst, 'utf-8') === text) return 'current';
  mkdirSync(dirname(dst), { recursive: true });
  if (had) copyFileSync(dst, `${dst}.bak`);
  writeFileSync(dst, text);
  return had ? 'replaced' : 'copied';
}

export interface CheckLine { status: 'ok' | 'fail' | 'info'; text: string }

/** One printed line: `ok: ...`, `FAIL: ...` (the canonical key, upper-cased) or `info: ...`. */
export function formatCheckLine(l: CheckLine): string {
  return `${l.status === 'fail' ? l.status.toUpperCase() : l.status}: ${l.text}`;
}

function skillCheck(projectRoot: string, home: string): CheckLine {
  const src = skillSource(home);
  const dst = skillTarget(projectRoot);
  const rel = relative(projectRoot, dst);
  if (!existsSync(src)) {
    return existsSync(dst)
      ? { status: 'info', text: `${rel} is present; its source ${src} is not installed, so currency is not checked` }
      : { status: 'fail', text: `skill ${SKILL_NAME} is not in ${dirname(dirname(src))} (a KG install older than PR sub-project 5) | fix: bash install.sh in the knowledge-graph source, then kg pr setup` };
  }
  if (!existsSync(dst)) return { status: 'fail', text: `${rel} is missing | fix: kg pr setup` };
  return readFileSync(src, 'utf-8') === readFileSync(dst, 'utf-8')
    ? { status: 'ok', text: `${rel} is current` }
    : { status: 'fail', text: `${rel} differs from ${src} | fix: kg pr setup (local edits are kept as SKILL.md.bak)` };
}

function hookCheck(projectRoot: string): CheckLine {
  if (!existsSync(join(projectRoot, GATE_HOOK_REL))) return { status: 'fail', text: `${GATE_HOOK_REL} is missing | fix: kg setup-hooks` };
  const registered = ['settings.local.json', 'settings.json'].some(f => {
    try {
      const s = JSON.parse(readFileSync(join(projectRoot, '.claude', f), 'utf-8')) as { hooks?: { PreToolUse?: { matcher?: string; hooks?: { command?: string }[] }[] } };
      return (s.hooks?.PreToolUse ?? []).some(e => e.matcher === 'Bash' && (e.hooks ?? []).some(h => String(h.command ?? '').includes(GATE_HOOK_REL)));
    } catch { return false; }
  });
  return registered
    ? { status: 'ok', text: `${GATE_HOOK_REL} is installed and registered` }
    : { status: 'fail', text: `${GATE_HOOK_REL} is not registered for Bash in .claude/settings.local.json | fix: kg setup-hooks` };
}

/** `kg pr setup --check` (spec 4.2): verify without writing. */
export function setupCheck(projectRoot: string, o: { home?: string; userFile?: string; env?: NodeJS.ProcessEnv } = {}): CheckLine[] {
  const lines: CheckLine[] = [];
  let settings: LoadedSettings | null = null;
  try { settings = loadSettings({ projectRoot, userFile: o.userFile, env: o.env }); }
  catch (e) { lines.push({ status: 'fail', text: `settings: ${(e as Error).message}` }); }
  if (settings) {
    for (const f of settings.findings) lines.push({ status: f.fatal ? 'fail' : 'info', text: f.message });
    if (!settings.findings.some(f => f.fatal)) lines.push({ status: 'ok', text: 'settings parse; F1, F3 and F4 pass' });
    lines.push(settings.adopted
      ? { status: 'ok', text: 'the pr section is in .knowledge-graph/settings.json' }
      : { status: 'fail', text: 'no pr section in .knowledge-graph/settings.json | fix: kg init' });
  }
  // Spec 4.2, 5.2: each launcher on PATH, each step's runner resolved (a personal value is listed by F2 above).
  if (settings) for (const l of launcherReport(settings, { env: o.env, cwd: projectRoot, adopted: settings.adopted })) {
    lines.push({ status: l.ok ? 'ok' : 'fail', text: `${l.name}: ${l.detail}` });
  }
  lines.push(skillCheck(projectRoot, o.home ?? homedir()));
  lines.push(hookCheck(projectRoot));
  lines.push(git(projectRoot, ['check-ignore', '-q', LOCAL_SETTINGS_REL]).status === 0
    ? { status: 'ok', text: `${LOCAL_SETTINGS_REL} is ignored by git` }
    : { status: 'fail', text: `${LOCAL_SETTINGS_REL} is not ignored by git | fix: kg pr setup` });
  if (settings) {
    const a = activeTemplateSet(projectRoot, getSetting(settings, 'pr.gate.modes'), fullTemplateCheck);
    if (a.set) {
      lines.push({ status: 'ok', text: `template set ${a.set.set.name} v${a.set.set.version} (${a.source}) is valid and tracked` });
      for (const l of a.info.filter(x => x.startsWith('info: pr.gate.modes'))) lines.push({ status: 'info', text: l });
    } else for (const l of a.k1) lines.push({ status: 'fail', text: l });
  }
  return lines;
}
