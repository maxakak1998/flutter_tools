/**
 * Shared project artifacts (team-readiness spec 7.1, sub-project 4; workflow-tools 3A.4): the one installer behind
 * `kg init`, `kg setup-hooks` and `kg setup-skills`, and the per-target states `kg doctor` prints.
 * The list is artifacts.json in the package root of the running build (KG_ARTIFACTS_DIR overrides it, tests only),
 * so the artifacts always match the code that installs them (TR4 plan decision 1). A target's version is the first
 * 12 hex of the sha256 of its content; .knowledge-graph/installed.json records what was installed.
 */
import { createHash } from 'crypto';
import { spawnSync } from 'child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, dirname, isAbsolute, join, normalize } from 'path';
import { fileURLToPath } from 'url';
import { formatRefusal, readProjectFormat } from './sync/kg-format.js';
import { writeConfigWhole } from './sync/write-file.js';

export type ArtifactKind = 'rule' | 'skill' | 'hooks';
export interface ArtifactEntry { kind: ArtifactKind; source: string; target: string; previous?: string[] }
export type TargetKind = 'rule' | 'skill' | 'hook' | 'registrations';
export type ArtifactState = 'ok' | 'stale' | 'modified' | 'missing';
export interface Triple { event: string; matcher: string; command: string }
export interface ShippedTarget { target: string; kind: TargetKind; version: string; content?: string; triples?: Triple[]; previous?: string[] }
export interface TargetReport { target: string; kind: TargetKind; state: ArtifactState }
export interface ProjectReport { targets: TargetReport[]; where: 'shared' | 'local' | 'both' | 'none'; notes: string[]; projectFormat: number }
export interface InstallLine { action: 'added' | 'updated' | 'unchanged' | 'kept' | 'removed legacy' | 'kept legacy' | 'moved' | 'not managed'; target: string; detail?: string; backup?: string }
export interface InstallResult { lines: InstallLine[]; changed: boolean }

export const INSTALLED_REL = '.knowledge-graph/installed.json';
export const SHARED_SETTINGS_REL = '.claude/settings.json';
export const LOCAL_SETTINGS_REL = '.claude/settings.local.json';
/** installed.json key of the KG part of the shared registrations. */
export const REGISTRATIONS_TARGET = '.claude/settings.json#hooks';
export const LEGACY_SKILLS_REL = '.claude/skills/knowledge-graph';
/** Retired in U6 (replaced by kg-work): `kg init` removes it when it is a shipped version, else keeps it; never "not managed". */
export const PR_SKILL_DIR = '.claude/skills/kg-pr-flow';
/** Every version of the retired kg-pr-flow skill that shipped (git log -- skills/kg-pr-flow/SKILL.md, through contentVersion). */
export const RETIRED_PR_SKILL_VERSIONS = ['d36258261ee8', 'b166beca8eb2', '40b10cc1f51c', '1fb684b50dbf'];
/** Retired hooks: scripts no build generates any more (consult-push R-5: the four consult-gate scripts; hook-dead-chain: the start-mark script, and the hooks a new one replaced). `kg init` removes them. */
export const RETIRED_HOOK_SCRIPTS = ['kg-require-consult-before-edit.sh', 'kg-mark-consulted.sh', 'kg-mark-consulted-bash.sh', 'kg-clear-consulted-after-edit.sh', 'kg-learning-capture-check.sh', 'kg-mark-tool-used.sh', 'kg-mark-state-used.sh', 'kg-track-code-edits.sh', 'kg-collect-plan-findings.sh', 'kg-clear-plan-reviewed-after-exit.sh', 'kg-mark-domains-checked.sh', 'kg-require-domain-check.sh', 'kg-source-category-check.sh', 'kg-entity-decomposition-check.sh', 'kg-require-golden-evidence.sh', 'kg-require-validate-evidence.sh', 'kg-tag-actor.sh', 'kg-shell-start.sh', 'kg-sync-conflict-check.sh'];
/**
 * Every version of each retired script that the generator shipped (setup-hooks.sh at each commit that changed it while it
 * shipped, run in a scratch project, through contentVersion). A project with no installed.json (`kg setup-hooks --local`)
 * still has its unedited copy removed.
 */
export const RETIRED_HOOK_VERSIONS: Record<string, string[]> = {
  'kg-require-consult-before-edit.sh': ['2907f0b136d9', '3ace516b9604', '653cdc241371', 'aa5bc3d820c9', 'bd08985f03d9', 'cd4be357ff68'],
  'kg-mark-consulted.sh': ['b76fbe81c0b2', 'ebb5cb78cfaa'],
  'kg-mark-consulted-bash.sh': ['240e7ce76dd8', '45f113768a88', '7f1672fa155e'],
  'kg-clear-consulted-after-edit.sh': ['658e2f3e43f1', 'f6b226033d82'],
  'kg-learning-capture-check.sh': ['35dc13fec8e7', '63e0ac1c88bb', '6d74553ca3a7', '8093cc92db70', '87a40aba77b2', 'cc652c562505', 'cd84ab1d4997', 'd66aa07bb47a', 'dc19387c668e', 'fd63a320205a'],
  'kg-mark-tool-used.sh': ['6255a98a879e', 'b519a0a41674'],
  'kg-mark-state-used.sh': ['2fe857481ed5', '864e88bb6c99'],
  'kg-track-code-edits.sh': ['0376c334624a', '627a1db59957'],
  'kg-collect-plan-findings.sh': ['1b3d869fc96c', '59b560f96e81', '7dbf18262591', 'b573dbfb2dfb', 'bef5b99b2ffd'],
  'kg-clear-plan-reviewed-after-exit.sh': ['942a9af7bb85', 'ffb7a9fad783'],
  'kg-mark-domains-checked.sh': ['ebcf866729b0', '446c939474dc'],
  'kg-require-domain-check.sh': ['0eec3a21ca6e', '238ab924d745'],
  'kg-source-category-check.sh': ['0a2e39ddb4cd'],
  'kg-entity-decomposition-check.sh': ['dedae700e2a4'],
  'kg-require-golden-evidence.sh': ['935cd848ebe9'],
  'kg-require-validate-evidence.sh': ['1367f6dc64bc'],
  'kg-tag-actor.sh': ['7a1904b87890'],
  'kg-shell-start.sh': ['a7e2a52911e3', 'd6441f18a3e5'],
  'kg-sync-conflict-check.sh': ['7ef8e5fddf18', '91d2e1e273eb', 'c95a2d275abb', 'f7436450a92e'],
};
/** A script that is not retired but whose registration under one event and matcher is (the MCP registration of it stays). */
export const RETIRED_HOOK_REGISTRATIONS: Array<{ event: string; matcher: string; script: string }> = [
  { event: 'PostToolUseFailure', matcher: 'Bash', script: 'kg-tool-failure.sh' },
  { event: 'SubagentStop', matcher: '', script: 'kg-nudge-subagent-learning.sh' }, // the helper is told at its start instead
  // Replaced by the one `Agent|Task` registration.
  { event: 'PostToolUse', matcher: 'Agent', script: 'kg-nudge-subagent-learning.sh' },
  { event: 'PostToolUse', matcher: 'Task', script: 'kg-nudge-subagent-learning.sh' },
  // Replaced by the one `Edit|Write` registration. Only the bare form of a --local file (`kg init` would move it beside the new
  // one): the shared `kg-run.sh goal pre-edit` is the installer's own and leaves when the new registrations are written.
  { event: 'PreToolUse', matcher: 'Edit', script: 'kg goal pre-edit' },
  { event: 'PreToolUse', matcher: 'Write', script: 'kg goal pre-edit' },
  { event: 'SessionStart', matcher: '', script: 'kg-session-end-cleanup.sh' }, // `kg prime` does the clean-up of a session start
];

const namesScript = (command: string, script: string): boolean => new RegExp(`(^|[\\s/"'])${script.replace(/\./g, '\\.')}(["']|\\s|$)`).test(command);

/**
 * A retired registration: a retired script under ANY event and matcher, in any command form (bare path,
 * `"$CLAUDE_PROJECT_DIR"/...`, absolute path, through kg-run.sh), or a retired (event, matcher) of a script that stays.
 */
export function isRetiredHookRegistration(event: string, matcher: string, command: unknown): boolean {
  if (typeof command !== 'string') return false;
  return RETIRED_HOOK_SCRIPTS.some((s) => namesScript(command, s))
    || runsRetiredKgCommand(command)
    || RETIRED_HOOK_REGISTRATIONS.some((r) => r.event === event && r.matcher === matcher && namesScript(command, r.script));
}

/** `kg` subcommands no registration runs any more (`kg hook post-tool` does their work), bare or through kg-run.sh. */
export const RETIRED_KG_COMMANDS = ['goal bind', 'goal on-close', 'goal on-anchor', 'session audit'];
const runsRetiredKgCommand = (command: string): boolean => RETIRED_KG_COMMANDS.some((c) => new RegExp(`(?:^kg|kg-run\\.sh["']?) ${c}$`).test(command));

/**
 * Retired hooks whose work a new hook took over. They leave only when the new registrations are written: in a project
 * whose registrations a person edited (kept as they are) they stay, so no check or record is lost.
 */
const REPLACED_SCRIPTS = ['kg-mark-domains-checked.sh', 'kg-require-domain-check.sh', 'kg-source-category-check.sh', 'kg-entity-decomposition-check.sh', 'kg-require-golden-evidence.sh', 'kg-require-validate-evidence.sh', 'kg-tag-actor.sh', 'kg-shell-start.sh', 'kg-sync-conflict-check.sh'];
const isReplaced = (event: string, matcher: string, command: string): boolean =>
  REPLACED_SCRIPTS.some((s) => namesScript(command, s)) || runsRetiredKgCommand(command)
  || RETIRED_HOOK_REGISTRATIONS.some((r) => r.event === event && r.matcher === matcher && namesScript(command, r.script) && r.event !== 'PostToolUseFailure');
export const RUN_WRAPPER = '"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-run.sh';
const SKILL_TARGET = /^\.claude\/skills\/[^/]+\/SKILL\.md$/;

export function contentVersion(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

/** The package root of the running build: the folder above dist/ (or above src/ under tsx). */
export function artifactsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.KG_ARTIFACTS_DIR || join(dirname(fileURLToPath(import.meta.url)), '..');
}

/** The one target check (ruling TR-7): Claude Code discovers only .claude/skills/<name>/SKILL.md. */
export function checkSkillTarget(target: string): string | null {
  return SKILL_TARGET.test(target) ? null : `skill target ${target} is not .claude/skills/<name>/SKILL.md, so Claude Code would not discover it`;
}

function safeRel(p: unknown): p is string {
  return typeof p === 'string' && p.length > 0 && !isAbsolute(p) && !normalize(p).split('/').includes('..');
}

export function readArtifactList(dir: string): ArtifactEntry[] {
  const file = join(dir, 'artifacts.json');
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, 'utf-8')); } catch (e) { throw new Error(`cannot read the artifact list ${file}: ${(e as Error).message}`); }
  const list = (raw as { artifacts?: unknown } | null)?.artifacts;
  if (!Array.isArray(list)) throw new Error(`${file}: "artifacts" must be an array`);
  const seen = new Set<string>();
  let hooks = 0;
  return list.map((e, i) => {
    const x = (e ?? {}) as Partial<ArtifactEntry>;
    if (x.kind !== 'rule' && x.kind !== 'skill' && x.kind !== 'hooks') throw new Error(`${file} entry ${i}: kind must be rule, skill or hooks`);
    if (!safeRel(x.source) || !safeRel(x.target)) throw new Error(`${file} entry ${i}: source and target must be relative paths inside their folder`);
    if (x.kind === 'skill') { const r = checkSkillTarget(x.target); if (r) throw new Error(`${file} entry ${i}: ${r}`); }
    if (x.kind === 'hooks' && ++hooks > 1) throw new Error(`${file}: more than one hooks entry`);
    if (seen.has(x.target)) throw new Error(`${file}: target ${x.target} listed twice`);
    seen.add(x.target);
    if (x.previous !== undefined && !(Array.isArray(x.previous) && x.previous.every((v) => typeof v === 'string' && /^[0-9a-f]{12}$/.test(v)))) {
      throw new Error(`${file} entry ${i}: previous must be a list of 12-hex versions`);
    }
    return { kind: x.kind, source: x.source, target: x.target, ...(x.previous ? { previous: x.previous } : {}) };
  });
}

/** R9 + TR4: one hash over artifacts.json and every source it names; ARTIFACTS_HASH in src/version.ts pins it. */
export function artifactsHash(dir: string): string {
  const h = createHash('sha256');
  h.update(readFileSync(join(dir, 'artifacts.json')));
  for (const e of readArtifactList(dir)) { h.update(`\0${e.source}\0`); h.update(readFileSync(join(dir, e.source))); }
  return h.digest('hex').slice(0, 16);
}

/** Spec 7.1: a KG registration is a command that starts with `kg ` or names .claude/hooks/kg-. */
export function isKgCommand(cmd: unknown): boolean {
  return typeof cmd === 'string' && (/^kg\s/.test(cmd) || cmd.includes('.claude/hooks/kg-'));
}
/** A shared registration runs kg through kg-run.sh, so a teammate without kg gets no error (spec 7.1). */
export function toSharedCommand(cmd: string): string {
  return /^kg\s/.test(cmd) ? `${RUN_WRAPPER} ${cmd.replace(/^kg\s+/, '')}` : cmd;
}
export function normalizeKgCommand(cmd: string): string {
  return cmd.startsWith(`${RUN_WRAPPER} `) ? `kg ${cmd.slice(RUN_WRAPPER.length + 1)}` : cmd;
}

type HookCmd = { type?: string; command?: string; [k: string]: unknown };
type HookEntry = { matcher?: string; hooks?: HookCmd[] };
export type Settings = Record<string, unknown> & { hooks?: Record<string, HookEntry[]> };

const line = (t: Triple) => `${t.event}\t${t.matcher}\t${t.command}`;

export function kgTriples(settings: unknown): Triple[] {
  const hooks = (settings as Settings | null)?.hooks;
  if (!hooks || typeof hooks !== 'object') return [];
  const out = new Map<string, Triple>();
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) for (const h of entry?.hooks ?? []) {
      if (!isKgCommand(h?.command)) continue;
      const t = { event, matcher: entry.matcher ?? '', command: h.command as string };
      out.set(line(t), t);
    }
  }
  return [...out.keys()].sort().map((k) => out.get(k)!);
}

/** Order-insensitive (TR4 plan decision 5). */
export function registrationsVersion(triples: Triple[]): string {
  return contentVersion([...new Set(triples.map(line))].sort().join('\n'));
}

export function stripKgRegistrations(settings: Settings): { settings: Settings; removed: number } {
  const copy = JSON.parse(JSON.stringify(settings ?? {})) as Settings;
  let removed = 0;
  if (!copy.hooks || typeof copy.hooks !== 'object') return { settings: copy, removed };
  for (const event of Object.keys(copy.hooks)) {
    const entries = (Array.isArray(copy.hooks[event]) ? copy.hooks[event] : [])
      .map((entry) => {
        const keep = (entry.hooks ?? []).filter((h) => !isKgCommand(h?.command));
        removed += (entry.hooks ?? []).length - keep.length;
        return { ...entry, hooks: keep };
      })
      .filter((entry) => entry.hooks.length > 0);
    if (entries.length > 0) copy.hooks[event] = entries; else delete copy.hooks[event];
  }
  if (Object.keys(copy.hooks).length === 0) delete copy.hooks;
  return { settings: copy, removed };
}

/** A KG registration this installer owns: runs kg through kg-run.sh, or bare `kg ...`. A person's own kg-*.sh is not owned. */
function isOwnedCommand(cmd: unknown): boolean {
  return typeof cmd === 'string' && (cmd.startsWith(`${RUN_WRAPPER} `) || /^kg\s/.test(cmd));
}

/** Add one hook object under (event, matcher), the way setup-hooks.sh's add_hook does (same matcher = same entry). */
function addHook(settings: Settings, event: string, matcher: string, hook: HookCmd): void {
  settings.hooks ??= {};
  const entries = (settings.hooks[event] ??= []);
  const entry = entries.find((e) => (e.matcher ?? '') === matcher);
  if (!entry) { entries.push({ matcher, hooks: [hook] }); return; }
  entry.hooks ??= [];
  if (!entry.hooks.some((h) => h.command === hook.command)) entry.hooks.push(hook);
}

/**
 * Make the KG registrations of `settings` equal `triples`, touching only the difference: a hook whose triple survives
 * keeps its object (timeout, async, statusMessage ...); a stale registration this installer owns is removed (a person's
 * own kg-*.sh is kept); a missing triple is added, copying the object of the same triple from `donors` (a local file
 * the registration moves out of) so its extras travel, else bare.
 */
export function mergeKgRegistrations(settings: Settings, triples: Triple[], donors: Settings[] = []): Settings {
  const out = JSON.parse(JSON.stringify(settings ?? {})) as Settings;
  const want = new Set(triples.map(line));
  if (out.hooks && typeof out.hooks === 'object') {
    for (const event of Object.keys(out.hooks)) {
      const entries = (Array.isArray(out.hooks[event]) ? out.hooks[event] : [])
        .map((entry) => ({ ...entry, hooks: (entry.hooks ?? []).filter((h) => !(isOwnedCommand(h?.command) && !want.has(line({ event, matcher: entry.matcher ?? '', command: h.command as string })))) }))
        .filter((entry) => entry.hooks.length > 0);
      if (entries.length > 0) out.hooks[event] = entries; else delete out.hooks[event];
    }
    if (Object.keys(out.hooks).length === 0) delete out.hooks;
  }
  for (const t of triples) {
    const donor = donors.flatMap((d) => Object.entries(d?.hooks ?? {}).filter(([ev]) => ev === t.event).flatMap(([, es]) => (es ?? []).filter((e) => (e.matcher ?? '') === t.matcher).flatMap((e) => e.hooks ?? [])))
      .find((h) => typeof h?.command === 'string' && toSharedCommand(h.command) === t.command);
    addHook(out, t.event, t.matcher, { ...(donor ?? { type: 'command' }), command: t.command });
  }
  return out;
}

/** Spec 7.1's four states, plus TR4 plan decision 6 for a target installed.json does not record. */
export function artifactState(o: { kind: TargetKind; file: string | null; recorded?: string; shipped: string }): ArtifactState {
  if (o.file === null) return 'missing';
  if (o.recorded === undefined) {
    if (o.file === o.shipped) return 'ok';
    return o.kind === 'hook' || o.kind === 'registrations' ? 'stale' : 'modified';
  }
  if (o.file === o.recorded) return o.file === o.shipped ? 'ok' : 'stale';
  return o.file === o.shipped ? 'ok' : 'modified';
}

/**
 * The version installed.json records for a target. With no record, a copy equal to an earlier shipped version (the target's
 * `previous` list) counts as recorded: it is an unedited old copy, so it is `stale` and gets replaced, not `modified` and kept
 * (Epic knowle-nxvw46h, R-9, E-9: a teammate whose installed.json never recorded the target still gets the new text).
 */
function recordedFor(t: ShippedTarget, file: string | null, recorded: Record<string, string>): string | undefined {
  const r = recorded[t.target];
  return r === undefined && file !== null && (t.previous ?? []).includes(file) ? file : r;
}

/** Runs the shipped setup-hooks.sh in a temp folder: the generated scripts, and its registrations in shared form. */
export function generateHooks(scriptPath: string): { files: Map<string, string>; triples: Triple[] } {
  const tmp = mkdtempSync(join(tmpdir(), 'kg-hooks-gen-'));
  try {
    const r = spawnSync('bash', [scriptPath], { cwd: tmp, env: { ...process.env, PWD: tmp }, encoding: 'utf-8' });
    if (r.status !== 0) {
      const last = `${r.stderr ?? ''}\n${r.stdout ?? ''}`.trim().split('\n').filter(Boolean).pop() ?? '';
      throw new Error(`hook generation failed (${scriptPath}): ${last.replace(/\x1b\[[0-9;]*m/g, '')}`);
    }
    const dir = join(tmp, '.claude', 'hooks');
    const files = new Map<string, string>();
    for (const name of readdirSync(dir).sort()) files.set(`.claude/hooks/${name}`, readFileSync(join(dir, name), 'utf-8'));
    const local = JSON.parse(readFileSync(join(tmp, LOCAL_SETTINGS_REL), 'utf-8'));
    return { files, triples: kgTriples(local).map((t) => ({ ...t, command: toSharedCommand(t.command) })) };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function shippedTargets(dir: string, only?: ArtifactKind): ShippedTarget[] {
  const out: ShippedTarget[] = [];
  for (const e of readArtifactList(dir)) {
    if (only && e.kind !== only) continue;
    if (e.kind === 'hooks') {
      const g = generateHooks(join(dir, e.source));
      for (const [target, content] of g.files) out.push({ target, kind: 'hook', version: contentVersion(content), content });
      out.push({ target: REGISTRATIONS_TARGET, kind: 'registrations', version: registrationsVersion(g.triples), triples: g.triples });
      continue;
    }
    const content = readFileSync(join(dir, e.source), 'utf-8');
    out.push({ target: e.target, kind: e.kind, version: contentVersion(content), content, ...(e.previous ? { previous: e.previous } : {}) });
  }
  return out;
}

function readSettings(path: string): Settings | null {
  if (!existsSync(path)) return null;
  const v = JSON.parse(readFileSync(path, 'utf-8')) as unknown;
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${path} is not a JSON object`);
  return v as Settings;
}

function currentVersion(root: string, t: ShippedTarget): string | null {
  if (t.kind === 'registrations') {
    const shipped = new Set((t.triples ?? []).map(line));
    // A retired registration is the installer's own: an untouched older project reads as old, not as edited.
    const triples = kgTriples(readSettings(join(root, SHARED_SETTINGS_REL)))
      .filter((x) => shipped.has(line(x)) || isOwnedCommand(x.command) || isRetiredHookRegistration(x.event, x.matcher, x.command));
    return triples.length > 0 ? registrationsVersion(triples) : null;
  }
  const p = join(root, t.target);
  return existsSync(p) ? contentVersion(readFileSync(p, 'utf-8')) : null;
}

export function readInstalled(root: string): Record<string, string> {
  try {
    const v = JSON.parse(readFileSync(join(root, INSTALLED_REL), 'utf-8'))?.artifacts;
    return v && typeof v === 'object' && !Array.isArray(v) ? { ...v } : {};
  } catch { return {}; }
}

/** Sorted keys, 2-space indent, final newline; written only when the text changes (decision 15). */
export function writeInstalled(root: string, artifacts: Record<string, string>): boolean {
  const sorted = Object.fromEntries(Object.keys(artifacts).sort().map((k) => [k, artifacts[k]]));
  const text = `${JSON.stringify({ artifacts: sorted }, null, 2)}\n`;
  const p = join(root, INSTALLED_REL);
  if (existsSync(p) && readFileSync(p, 'utf-8') === text) return false;
  mkdirSync(dirname(p), { recursive: true });
  writeConfigWhole(p, text);
  return true;
}

/**
 * `kg remove-hooks`: forget the hook scripts and registrations in installed.json, else they read "modified" at the next
 * `kg init`. A file that does not parse or holds no `artifacts` object is left as it is (false); a failed save throws.
 */
export function forgetHookTargets(root: string): boolean {
  try {
    const held = JSON.parse(readFileSync(join(root, INSTALLED_REL), 'utf-8'))?.artifacts;
    if (!held || typeof held !== 'object' || Array.isArray(held)) return false;
  } catch { return false; }
  writeInstalled(root, Object.fromEntries(Object.entries(readInstalled(root)).filter(([k]) => !k.startsWith('.claude/hooks/') && !k.includes('settings.json#hooks'))));
  return true;
}

function writeTarget(root: string, t: ShippedTarget): void {
  if (t.kind === 'registrations') {
    const p = join(root, SHARED_SETTINGS_REL);
    const merged = mergeKgRegistrations(readSettings(p) ?? {}, t.triples ?? [], [readSettings(join(root, LOCAL_SETTINGS_REL)) ?? {}]);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, `${JSON.stringify(merged, null, 2)}\n`);
    return;
  }
  const p = join(root, t.target);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, t.content ?? '');
  if (t.kind === 'hook') chmodSync(p, 0o755);
}

/**
 * Spec 7.1: KG registrations leave .claude/settings.local.json (backup first: .bak, or .bak.<timestamp> when one exists).
 * The shipped ones are already in the shared file; a person's own (not shipped) move there as they are.
 */
function moveLocalRegistrations(root: string, shipped: Triple[]): InstallLine | null {
  const p = join(root, LOCAL_SETTINGS_REL);
  const local = readSettings(p);
  if (!local) return null;
  const { settings, removed } = stripKgRegistrations(local);
  if (removed === 0) return null;
  const keep = new Set(shipped.map(line));
  const sharedPath = join(root, SHARED_SETTINGS_REL);
  const shared = readSettings(sharedPath) ?? {};
  let moved = 0;
  for (const [event, entries] of Object.entries(local.hooks ?? {})) {
    for (const entry of Array.isArray(entries) ? entries : []) for (const h of entry.hooks ?? []) {
      if (!isKgCommand(h?.command) || isRetiredHookRegistration(event, entry.matcher ?? '', h.command)) continue;
      const t = { event, matcher: entry.matcher ?? '', command: toSharedCommand(h.command as string) };
      if (keep.has(line(t))) continue;
      addHook(shared, event, t.matcher, { ...h, command: t.command });
      moved++;
    }
  }
  if (moved > 0) { mkdirSync(dirname(sharedPath), { recursive: true }); writeFileSync(sharedPath, `${JSON.stringify(shared, null, 2)}\n`); }
  const backup = existsSync(`${p}.bak`) ? `${LOCAL_SETTINGS_REL}.bak.${Date.now()}` : `${LOCAL_SETTINGS_REL}.bak`;
  copyFileSync(p, join(root, backup));
  writeFileSync(p, `${JSON.stringify(settings, null, 2)}\n`);
  return { action: 'moved', target: LOCAL_SETTINGS_REL, detail: `${removed} KG registration(s)`, backup };
}

/**
 * Retired hooks. Always runs (whatever the other registrations are judged to be): removes the retired
 * registrations (matched by event, matcher and command) from the shared and the local settings, never moving them,
 * deletes each retired script when it equals the version installed.json recorded (else keeps it), and drops their
 * installed.json entries. A registration of a script that stays is removed only where RETIRED_HOOK_REGISTRATIONS names it.
 */
export function retireHooks(root: string, recorded: Record<string, string>, overwrite: boolean, keepReplaced = false, keepShared = false): { lines: InstallLine[]; changed: boolean } {
  const lines: InstallLine[] = [];
  let changed = false;
  for (const rel of keepShared ? [LOCAL_SETTINGS_REL] : [SHARED_SETTINGS_REL, LOCAL_SETTINGS_REL]) {
    const p = join(root, rel);
    const settings = readSettings(p);
    if (!settings?.hooks || typeof settings.hooks !== 'object') continue;
    let removed = 0;
    for (const [event, entries] of Object.entries(settings.hooks)) {
      if (!Array.isArray(entries)) continue;
      const kept = entries.map((entry) => {
        const hooks = (entry.hooks ?? []).filter((h) => !isRetiredHookRegistration(event, entry.matcher ?? '', h?.command)
          || (keepReplaced && isReplaced(event, entry.matcher ?? '', h.command as string)));
        removed += (entry.hooks ?? []).length - hooks.length;
        return { ...entry, hooks };
      }).filter((entry) => (entry.hooks ?? []).length > 0);
      if (kept.length > 0) settings.hooks[event] = kept; else delete settings.hooks[event];
    }
    if (removed === 0) continue;
    writeFileSync(p, `${JSON.stringify(settings, null, 2)}\n`);
    lines.push({ action: 'removed legacy', target: rel, detail: `${removed} retired hook registration(s)` });
    changed = true;
  }
  const sharedCommands = keepShared ? kgTriples(readSettings(join(root, SHARED_SETTINGS_REL))).map((t) => t.command) : [];
  for (const name of RETIRED_HOOK_SCRIPTS) {
    if (keepReplaced && REPLACED_SCRIPTS.includes(name)) continue;
    if (keepShared && sharedCommands.some((c) => namesScript(c, name))) continue; // the shared file still runs it
    const target = `.claude/hooks/${name}`;
    const p = join(root, target);
    if (existsSync(p)) {
      const v = contentVersion(readFileSync(p, 'utf-8'));
      if (overwrite || recorded[target] === v || (RETIRED_HOOK_VERSIONS[name] ?? []).includes(v)) { rmSync(p); lines.push({ action: 'removed legacy', target }); changed = true; }
      else lines.push({ action: 'kept', target });
    }
    delete recorded[target];
  }
  return { lines, changed };
}

/**
 * The retirement alone, for `kg setup-hooks --local` (which runs setup-hooks.sh, not the installer): reads and rewrites
 * installed.json. In a project whose hooks are shared it leaves the committed file and the scripts that file runs as they
 * are: the new registrations are only local, so teammates would lose their guards, and `kg init` would read the edited file
 * as a person's.
 */
export function retireHooksInProject(root: string, overwrite = false): InstallLine[] {
  const refusal = formatRefusal(readProjectFormat(join(root, '.knowledge-graph', 'config.json')));
  if (refusal) throw new Error(refusal);
  const recorded = readInstalled(root);
  const shared = kgTriples(readSettings(join(root, SHARED_SETTINGS_REL))).length > 0;
  const retired = retireHooks(root, recorded, overwrite, false, shared);
  if (existsSync(join(root, INSTALLED_REL))) writeInstalled(root, recorded); // a --local project has none: never create one
  return retired.lines;
}

function removeIfEmpty(dir: string): void {
  try { if (readdirSync(dir).length === 0) rmSync(dir, { recursive: true }); } catch { /* absent */ }
}

/** Decision 7: a nested copy equal to the shipped version or an earlier shipped version goes; any other is kept. */
function cleanLegacySkills(root: string, targets: ShippedTarget[]): InstallLine[] {
  const lines: InstallLine[] = [];
  for (const t of targets) {
    if (t.kind !== 'skill') continue;
    const rel = `${LEGACY_SKILLS_REL}/${basename(dirname(t.target))}/SKILL.md`;
    const p = join(root, rel);
    if (!existsSync(p)) continue;
    const v = contentVersion(readFileSync(p, 'utf-8'));
    if (v === t.version || (t.previous ?? []).includes(v)) {
      rmSync(p);
      removeIfEmpty(dirname(p));
      lines.push({ action: 'removed legacy', target: rel });
    } else {
      lines.push({ action: 'kept legacy', target: rel });
    }
  }
  removeIfEmpty(join(root, LEGACY_SKILLS_REL));
  return lines;
}

/** The retired kg-pr-flow skill: removed when it equals a version that shipped, kept (and said so) when a person edited it. */
function cleanRetiredSkill(root: string): InstallLine[] {
  const rel = `${PR_SKILL_DIR}/SKILL.md`;
  const p = join(root, rel);
  if (!existsSync(p)) return [];
  if (!RETIRED_PR_SKILL_VERSIONS.includes(contentVersion(readFileSync(p, 'utf-8')))) return [{ action: 'kept legacy', target: rel }];
  rmSync(p);
  removeIfEmpty(dirname(p));
  return [{ action: 'removed legacy', target: rel }];
}

/** Files in a KG folder no entry names (spec 7.1: a note, never a state). Only the folders of `kinds` are scanned. */
export function notManaged(root: string, targets: string[], kinds: Set<TargetKind>): { target: string; detail?: string }[] {
  const known = new Set(targets);
  const ls = (rel: string) => { try { return readdirSync(join(root, rel)).sort(); } catch { return [] as string[]; } };
  const out: { target: string; detail?: string }[] = [];
  if (kinds.has('hook')) for (const f of ls('.claude/hooks')) if (f.startsWith('kg-') && !known.has(`.claude/hooks/${f}`)) out.push({ target: `.claude/hooks/${f}` });
  if (kinds.has('skill')) {
    for (const d of ls('.claude/skills')) {
      if (!(d.startsWith('kg-') || d.startsWith('knowledge-graph'))) continue;
      if (`.claude/skills/${d}` === PR_SKILL_DIR) continue;
      if (`.claude/skills/${d}` === LEGACY_SKILLS_REL) {
        if (existsSync(join(root, LEGACY_SKILLS_REL, 'SKILL.md'))) out.push({ target: `${LEGACY_SKILLS_REL}/SKILL.md`, detail: 'a hand-written hub; it routes to nested copies that may be gone' });
        continue;
      }
      if (!known.has(`.claude/skills/${d}/SKILL.md`)) out.push({ target: `.claude/skills/${d}/` });
    }
  }
  if (kinds.has('rule')) for (const f of ls('.claude/rules')) if (f.startsWith('knowledge-graph') && !known.has(`.claude/rules/${f}`)) out.push({ target: `.claude/rules/${f}` });
  return out;
}

/** The one installer (spec 7.1): kg init (all kinds), kg setup-hooks (hooks), kg setup-skills (skill). */
export function installArtifacts(root: string, o: { dir?: string; only?: ArtifactKind; overwrite?: boolean } = {}): InstallResult {
  const refusal = formatRefusal(readProjectFormat(join(root, '.knowledge-graph', 'config.json')));
  if (refusal) throw new Error(refusal);
  const targets = shippedTargets(o.dir ?? artifactsDir(), o.only);
  const recorded = readInstalled(root);
  const lines: InstallLine[] = [];
  let changed = false;
  const judge = (t: ShippedTarget) => {
    const file = currentVersion(root, t);
    return { file, state: artifactState({ kind: t.kind, file, recorded: recordedFor(t, file, recorded), shipped: t.version }) };
  };
  // The registrations are judged before the retired ones leave: without them the rest would read as a person's edit.
  const registrations = targets.find((t) => t.kind === 'registrations');
  const judged = registrations && judge(registrations);
  if (!o.only || o.only === 'hooks') {
    const retired = retireHooks(root, recorded, !!o.overwrite, judged?.state === 'modified' && !o.overwrite);
    lines.push(...retired.lines);
    if (retired.changed) changed = true;
  }
  for (const t of targets) {
    const { file, state } = t === registrations ? judged! : judge(t);
    if (state === 'ok') { recorded[t.target] = t.version; lines.push({ action: 'unchanged', target: t.target }); continue; }
    if (state === 'modified' && !o.overwrite) { lines.push({ action: 'kept', target: t.target }); continue; }
    writeTarget(root, t);
    recorded[t.target] = t.version;
    changed = true;
    lines.push({ action: file === null ? 'added' : 'updated', target: t.target });
  }
  if (!o.only || o.only === 'hooks') {
    const moved = moveLocalRegistrations(root, targets.find((t) => t.kind === 'registrations')?.triples ?? []);
    if (moved) { lines.push(moved); changed = true; }
  }
  if (!o.only || o.only === 'skill') {
    const legacy = cleanLegacySkills(root, targets);
    if (legacy.some((l) => l.action === 'removed legacy')) changed = true;
    lines.push(...legacy);
    const retired = cleanRetiredSkill(root);
    if (retired.some((l) => l.action === 'removed legacy')) changed = true;
    lines.push(...retired);
  }
  // Scan only the folders of the kinds this run ships: kg setup-skills never reports hook files, and a list without
  // a hooks entry never reports the hooks folder.
  const kinds = new Set<TargetKind>(targets.map((t) => t.kind));
  for (const n of notManaged(root, targets.map((t) => t.target), kinds)) lines.push({ action: 'not managed', target: n.target, detail: n.detail });
  if (writeInstalled(root, recorded)) changed = true;
  return { lines, changed };
}

/** For kg doctor: every shipped target's state, where the KG registrations live, and the notes. */
export function inspectProject(root: string, dir: string = artifactsDir(), precomputed?: ShippedTarget[]): ProjectReport {
  const shipped = precomputed ?? shippedTargets(dir);
  const recorded = readInstalled(root);
  const targets = shipped.map((t) => ({ target: t.target, kind: t.kind, state: artifactState({ kind: t.kind, file: currentVersion(root, t), recorded: recordedFor(t, currentVersion(root, t), recorded), shipped: t.version }) }));
  const inShared = kgTriples(readSettings(join(root, SHARED_SETTINGS_REL))).length > 0;
  const inLocal = kgTriples(readSettings(join(root, LOCAL_SETTINGS_REL))).length > 0;
  const where = inShared && inLocal ? 'both' : inShared ? 'shared' : inLocal ? 'local' : 'none';
  const notes = notManaged(root, shipped.map((t) => t.target), new Set<TargetKind>(shipped.map((t) => t.kind)))
    .map((n) => `not managed: ${n.target}${n.detail ? ` (${n.detail})` : ''}`);
  for (const t of shipped) {
    if (t.kind !== 'skill') continue;
    const rel = `${LEGACY_SKILLS_REL}/${basename(dirname(t.target))}/SKILL.md`;
    if (existsSync(join(root, rel))) notes.push(`legacy nested copy: ${rel} (kg init removes it when it equals a shipped version)`);
  }
  if (existsSync(join(root, PR_SKILL_DIR, 'SKILL.md'))) notes.push(`retired skill: ${PR_SKILL_DIR}/SKILL.md (replaced by kg-work; kg init removes SKILL.md when it equals a shipped version; a kept or edited copy, or a leftover SKILL.md.bak, stays until you delete the folder by hand)`);
  return { targets, where, notes, projectFormat: readProjectFormat(join(root, '.knowledge-graph', 'config.json')) };
}

/** The command that replaces an edited target: setup-hooks for hook scripts and their registrations, setup-skills for skills, kg init for the rest (the protocol rule). */
function overwriteCommand(target: string): string {
  if (target.startsWith('.claude/hooks/') || target === REGISTRATIONS_TARGET) return 'kg setup-hooks';
  if (target.startsWith('.claude/skills/')) return 'kg setup-skills';
  return 'kg init';
}

export function formatInstallLine(l: InstallLine): string {
  switch (l.action) {
    case 'kept': return `kept: locally modified ${l.target} (${overwriteCommand(l.target)} --overwrite ${RETIRED_HOOK_SCRIPTS.some((s) => l.target.endsWith(`/${s}`)) ? 'deletes' : 'replaces'} it)`;
    case 'kept legacy': return `kept legacy ${l.target} (differs from every shipped version)`;
    case 'moved': return `moved ${l.detail} out of ${l.target} (backup ${l.backup ?? `${l.target}.bak`})`;
    case 'not managed': return `not managed: ${l.target}${l.detail ? ` (${l.detail})` : ''}`;
    default: return `${l.action} ${l.target}${l.detail ? ` (${l.detail})` : ''}`;
  }
}
