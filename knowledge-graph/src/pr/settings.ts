/**
 * Layered settings (spec 5, D19): a neutral KG mechanism, the PR flow is its first user.
 * Precedence: default < user < shared < local < env (KG_SETTINGS) < flag, except locked
 * keys (shared or default only) and stricter-only keys (only ever turned on).
 */
import { existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { basename, join } from 'path';
import { OLD_NAMES, PR_DEFAULTS, APPROVAL_POINTS, policyOf, overrideKeyOf } from './config.js';
import { unfitSettings } from './known-settings.js';

export type Layer = 'default' | 'user' | 'shared' | 'local' | 'env' | 'flag';
const ORDER: Layer[] = ['default', 'user', 'shared', 'local', 'env', 'flag'];

export const SOURCE_OF: Record<Layer, string> = {
  default: 'built-in default',
  user: '~/.knowledge-graph/knowledge.json',
  shared: '.knowledge-graph/settings.json',
  local: '.knowledge-graph/settings.local.json',
  env: 'KG_SETTINGS',
  flag: 'command flag',
};

export interface SettingsFinding { rule: 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7' | 'F8'; source: string; key: string; message: string; fatal: boolean }

export interface LoadedSettings {
  /** Effective values: `{ pr: {...}, agents: {...} }`. */
  values: Record<string, unknown>;
  /** Dotted leaf key -> the layer its effective value came from. */
  layerOf: Record<string, Layer>;
  /** The shared file has a `pr` object (spec 5 "Adoption"). */
  adopted: boolean;
  /** What a message that asks someone to edit a layer calls it: the full path in a linked worktree (`fullPaths`). */
  names: Record<Layer, string>;
  findings: SettingsFinding[];
  overrides: { key: string; layer: Layer }[];
}

export interface LoadOptions {
  /** Folder holding `.knowledge-graph/`; null outside a project (user and default layers only). */
  projectRoot: string | null;
  /** Messages name the shared and the local file with their full path (a linked worktree: the short name would lead to its own copy). */
  fullPaths?: boolean;
  /** Defaults to ~/.knowledge-graph/knowledge.json, resolved at call time. */
  userFile?: string;
  env?: NodeJS.ProcessEnv;
  /** A command's own flags, in the same shape (`{ pr: { steps: ... } }`). */
  flags?: Record<string, unknown>;
}

/** A settings file or KG_SETTINGS that does not parse: exit 2. */
export class SettingsError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function readLayerFile(path: string, label: string): Obj | null {
  if (!existsSync(path)) return null;
  let v: unknown;
  try { v = JSON.parse(readFileSync(path, 'utf-8')); } catch (e) { throw new SettingsError(`${label}: does not parse: ${(e as Error).message}`); }
  if (!isObj(v)) throw new SettingsError(`${label}: is not a JSON object`);
  return v;
}

/** The sections that are settings (the user file holds other config): what the reader takes and what `kg settings set` writes. */
export const SECTIONS: readonly string[] = ['pr', 'agents', 'links', 'modules'];
function sections(o: Obj | null): Obj {
  return Object.fromEntries(SECTIONS.filter(s => o && isObj(o[s])).map(s => [s, (o as Obj)[s]]));
}

const onlySections = (o: Obj): Obj => Object.fromEntries(Object.entries(o).filter(([k]) => SECTIONS.includes(k)));

/** Dotted leaves; arrays and scalars are leaves; empty objects produce no leaf. */
export function flatten(o: unknown, prefix = '', acc: Map<string, unknown> = new Map()): Map<string, unknown> {
  if (isObj(o)) { for (const [k, v] of Object.entries(o)) flatten(v, prefix ? `${prefix}.${k}` : k, acc); }
  else if (prefix) acc.set(prefix, o);
  return acc;
}

function unflatten(leaves: Map<string, unknown>): Obj {
  const root: Obj = {};
  for (const [key, value] of leaves) {
    const parts = key.split('.');
    let cur: Obj = root;
    for (const p of parts.slice(0, -1)) { if (!isObj(cur[p])) cur[p] = {}; cur = cur[p] as Obj; }
    cur[parts[parts.length - 1]] = value;
  }
  return root;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** What a message calls each layer. */
type Names = Record<Layer, string>;

function namesOf(opts: LoadOptions): Names {
  if (!opts.fullPaths || !opts.projectRoot) return SOURCE_OF;
  return { ...SOURCE_OF, shared: join(opts.projectRoot, SOURCE_OF.shared), local: join(opts.projectRoot, SOURCE_OF.local) };
}

/** `whole`: each file as it stands, for F7 and F8; of the user file, which holds other config too, only the settings sections. */
function readLayers(opts: LoadOptions): { maps: Record<Layer, Map<string, unknown>>; raw: Record<Layer, Obj>; whole: Partial<Record<Layer, Obj>> } {
  const userFile = opts.userFile ?? join(homedir(), '.knowledge-graph', 'knowledge.json');
  const env = opts.env ?? process.env;
  const names = namesOf(opts);
  const whole: Partial<Record<Layer, Obj>> = {
    user: onlySections(readLayerFile(userFile, SOURCE_OF.user) ?? {}),
    shared: (opts.projectRoot && readLayerFile(join(opts.projectRoot, '.knowledge-graph', 'settings.json'), names.shared)) || {},
    local: (opts.projectRoot && readLayerFile(join(opts.projectRoot, '.knowledge-graph', 'settings.local.json'), names.local)) || {},
  };
  const raw: Record<Layer, Obj> = {
    default: { pr: PR_DEFAULTS },
    user: sections(whole.user ?? null),
    shared: sections(whole.shared ?? null),
    local: sections(whole.local ?? null),
    env: {},
    flag: sections(opts.flags ?? null),
  };
  if (env.KG_SETTINGS) {
    let v: unknown;
    try { v = JSON.parse(env.KG_SETTINGS); } catch (e) { throw new SettingsError(`KG_SETTINGS: does not parse: ${(e as Error).message}`); }
    if (!isObj(v)) throw new SettingsError('KG_SETTINGS: is not a JSON object');
    whole.env = v;
    raw.env = sections(v);
  }
  const maps = Object.fromEntries(ORDER.map(l => [l, flatten(raw[l])])) as Record<Layer, Map<string, unknown>>;
  return { maps, raw, whole };
}

/** What the rename of one layer remembers: the old key that gave each new key. */
type Renamed = Map<string, string>;

const USER_FIX = (where: string): string => `in ${where} give each old key's value to every new key it points to with ->, then delete the old key; an old key with only ignored entries is only deleted`;

/**
 * Old names read as new names inside one layer (Epic knowle-8n6fcpe, BR-8, BR-10, BR-15): per new key, the old value fills it
 * when the layer does not set it, and is dropped otherwise. The old key leaves the map, so no later step sees it. One F5
 * finding per layer that held an old key.
 */
function renameOldNames(layer: Layer, map: Map<string, unknown>, findings: SettingsFinding[], names: Names): Renamed {
  const renamed: Renamed = new Map();
  if (layer === 'default' || layer === 'flag') return renamed;
  const own = new Set(map.keys());
  const parts: string[] = [];
  const bare = (k: string): string => k.replace(/^pr\./, '');
  for (const [old, news] of Object.entries(OLD_NAMES)) {
    if (!map.has(old)) continue;
    const value = map.get(old);
    for (const nk of news) {
      if (own.has(nk)) parts.push(`${bare(old)} (ignored: ${bare(nk)} is set)`);
      else { map.set(nk, value); renamed.set(nk, old); parts.push(`${bare(old)} -> ${bare(nk)}`); }
    }
    map.delete(old);
  }
  if (parts.length) {
    const fix = layer === 'shared' || layer === 'local' ? 'kg init (renames them in the project files)' : USER_FIX(layer === 'user' ? SOURCE_OF.user : 'KG_SETTINGS');
    findings.push({ rule: 'F5', source: SOURCE_OF[layer], key: [...renamed.values()][0] ?? '', fatal: false, message: `F5 ${names[layer]}: old names read as new: ${parts.join(', ')} | fix: ${fix}` });
  }
  return renamed;
}

function f2Ignored(layer: Layer, key: string, v: unknown, team: unknown, names: Names, held: string = key): SettingsFinding {
  return {
    rule: 'F2', source: SOURCE_OF[layer], key, fatal: false,
    message: `F2 ${names[layer]}: ${held} ${JSON.stringify(v)} differs from the team's ${team === undefined ? 'unset' : JSON.stringify(team)}; ignored | fix: remove ${held} from ${names[layer]}`,
  };
}

const SECRET_PREFIXES = ['sk-', 'ghp_', 'github_pat_', 'glpat-', 'xoxb-', 'AKIA', 'AIza', 'eyJ'];
const SECRET_WORDS = new Set(['key', 'token', 'secret', 'password']);
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

/** Words of a key, split at `_`, `-` and case changes: `api_token` -> api, token; `maxTokens` -> max, tokens. */
export function keyWords(key: string): string[] {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[_-]+/).filter(Boolean);
}

/** Walk one layer's sections, arrays included: `[path, keyName, value]` per leaf. */
function* walk(o: unknown, path: string, keyName: string): Generator<[string, string, unknown]> {
  if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) yield* walk(o[i], `${path}[${i}]`, keyName); return; }
  if (isObj(o)) { for (const [k, v] of Object.entries(o)) yield* walk(v, path ? `${path}.${k}` : k, k); return; }
  yield [path, keyName, o];
}

/** F1, F3 and F4 (all fatal). Every layer but the built-in one. */
function checkFatal(raw: Record<Layer, Obj>, names: Names): SettingsFinding[] {
  const found: SettingsFinding[] = [];
  const sharedAgents = raw.shared.agents;
  if (isObj(sharedAgents) && 'launchers' in sharedAgents) {
    found.push({
      rule: 'F1', source: SOURCE_OF.shared, key: 'agents.launchers', fatal: true,
      message: `F1 ${names.shared}: agents.launchers is a per-machine setting | fix: move agents.launchers to ${names.user} (or ${names.local})`,
    });
  }
  for (const layer of ORDER) {
    if (layer === 'default') continue;
    for (const [path, keyName, value] of walk(raw[layer], '', '')) {
      const segments = path.replace(/\[\d+\]/g, '').split('.');
      const badKey = segments.some(seg => keyWords(seg).some(w => SECRET_WORDS.has(w)));
      const badValue = typeof value === 'string' && SECRET_PREFIXES.some(p => value.startsWith(p));
      if (badKey || badValue) {
        found.push({
          rule: 'F3', source: SOURCE_OF[layer], key: path, fatal: true,
          message: `F3 ${names[layer]}: ${path} looks like a secret; settings name environment variables, never hold keys | fix: put it in an environment variable and name it in credential_env`,
        });
      } else if (keyName === 'credential_env' && (typeof value !== 'string' || !ENV_NAME.test(value))) {
        found.push({
          rule: 'F3', source: SOURCE_OF[layer], key: path, fatal: true,
          message: `F3 ${names[layer]}: ${path} must be an environment variable name (^[A-Z][A-Z0-9_]*$) | fix: name the variable that holds the credential`,
        });
      }
    }
  }
  // F4 (spec 5.0; sub-project 4): a ccs profile starts Claude Code on another model, never the codex or gemini program (5.1).
  for (const layer of ORDER) {
    if (layer === 'default') continue;
    const agents = raw[layer].agents;
    const launchers = isObj(agents) ? agents.launchers : undefined;
    if (!isObj(launchers)) continue;
    for (const fam of ['codex', 'gemini']) {
      const v = launchers[fam];
      // the program is v[0] (base name), or the word after a leading npx
      const prog = Array.isArray(v) ? (basename(String(v[0])) === 'npx' ? v[1] : v[0]) : undefined;
      if (typeof prog !== 'string' || basename(prog) !== 'ccs') continue;
      found.push({
        rule: 'F4', source: SOURCE_OF[layer], key: `agents.launchers.${fam}`, fatal: true,
        message: `F4 ${names[layer]}: agents.launchers.${fam} starts ccs, which runs Claude Code | fix: remove agents.launchers.${fam} from ${names[layer]}; add a runner with "command": ["ccs","${fam}"] and the claude runner's args`,
      });
    }
  }
  // F6 (board-approvals): pr.approvals holds only the four points, each "agent" or "owner".
  for (const layer of ORDER) {
    if (layer === 'default') continue;
    const pr = raw[layer].pr;
    const approvals = isObj(pr) ? pr.approvals : undefined;
    if (!isObj(approvals)) continue;
    for (const [point, v] of Object.entries(approvals)) {
      if (!(APPROVAL_POINTS as readonly string[]).includes(point)) {
        found.push({ rule: 'F6', source: SOURCE_OF[layer], key: `pr.approvals.${point}`, fatal: true, message: `F6 ${names[layer]}: pr.approvals.${point} is not an approval point (${APPROVAL_POINTS.join(', ')}) | fix: remove pr.approvals.${point} from ${names[layer]}` });
      } else if (v !== 'agent' && v !== 'owner') {
        found.push({ rule: 'F6', source: SOURCE_OF[layer], key: `pr.approvals.${point}`, fatal: true, message: `F6 ${names[layer]}: pr.approvals.${point} must be "agent" or "owner" | fix: set pr.approvals.${point} to "agent" or "owner" in ${names[layer]}` });
      }
    }
  }
  return found;
}

/** F7 and F8 (never fatal: a refusal would stop every command and let a commit pass as "not gated"). A key F3 names is left to F3, so no secret is printed. */
function checkKnown(whole: Partial<Record<Layer, Obj>>, names: Names, fatal: SettingsFinding[]): SettingsFinding[] {
  return ORDER.flatMap(l => unfitSettings(whole[l] ?? {}, SECTIONS)
    .filter(u => !fatal.some(f => f.rule === 'F3' && f.source === SOURCE_OF[l] && f.key === u.key))
    .map(u => ({ rule: u.rule, source: SOURCE_OF[l], key: u.key, fatal: false, message: `${u.rule} ${names[l]}: ${u.text} | fix: ${u.fix}` })));
}

/**
 * The findings a write must not add (F1, F3, F4, F6, F7, F8), of the layers as they stand, or with one layer's file object swapped for
 * `replace` (what `kg settings set` would write): the write is refused when the swap adds one.
 */
export function writeFindings(opts: LoadOptions, replace?: { layer: Layer; obj: Record<string, unknown> }): SettingsFinding[] {
  const { raw, whole } = readLayers(opts);
  if (replace) { raw[replace.layer] = sections(replace.obj); whole[replace.layer] = replace.layer === 'user' ? onlySections(replace.obj) : replace.obj; }
  const fatal = checkFatal(raw, namesOf(opts));
  return [...fatal, ...checkKnown(whole, namesOf(opts), fatal)];
}

/** How a project's settings are loaded: both files lie in the main checkout. */
export interface SettingsRoots { projectRoot: string; fullPaths: boolean }

/** The one way from a project to its settings: a linked worktree reads the files of the main checkout, never its own copy. */
export function projectSettingsRoots(project: { projectDir: string; mainCheckout?: string }): SettingsRoots {
  return { projectRoot: project.projectDir, fullPaths: !!project.mainCheckout };
}

export function loadSettings(opts: LoadOptions): LoadedSettings {
  const { maps, raw, whole } = readLayers(opts);
  const names = namesOf(opts);
  const findings: SettingsFinding[] = checkFatal(raw, names);
  findings.push(...checkKnown(whole, names, findings));
  const renamedBy = Object.fromEntries(ORDER.map(l => [l, renameOldNames(l, maps[l], findings, names)])) as Record<Layer, Renamed>;
  const held = (l: Layer, key: string): string => renamedBy[l].get(key) ?? key;
  const overrides: { key: string; layer: Layer }[] = [];
  const effective = new Map<string, unknown>();
  const layerOf: Record<string, Layer> = {};
  const allKeys = new Set<string>();
  for (const l of ORDER) for (const k of maps[l].keys()) allKeys.add(k);

  for (const key of [...allKeys].sort()) {
    const policy = policyOf(key);
    const teamLayer: Layer | null = maps.shared.has(key) ? 'shared' : maps.default.has(key) ? 'default' : null;
    const teamValue = teamLayer ? maps[teamLayer].get(key) : undefined;
    let winner: Layer | null = null;
    let value: unknown = undefined;
    // the stricter value of a key that may only be tightened: `true` for a switch, "owner" for an approval point
    const strictest = policy === 'owner_only' ? 'owner' : true;
    // Walk the layers in precedence order so shared lands after user and before local.
    for (const l of ORDER) {
      if (!maps[l].has(key)) continue;
      const v = maps[l].get(key);
      if (l === 'default' || l === 'shared') {
        // never lowered by the team value; a built-in `owner` is only a default, which the shared file replaces
        if ((policy === 'stricter_only' || policy === 'owner_only') && value === strictest && winner !== 'default') continue;
        winner = l; value = v;
        continue;
      }
      if (policy === 'locked') {
        if (!same(v, teamValue)) findings.push(f2Ignored(l, key, v, teamValue, names, held(l, key)));
        continue;
      }
      if (policy === 'stricter_only' || policy === 'owner_only') {
        if (v === strictest) { winner = l; value = v; }
        else if (!same(v, teamValue)) findings.push(f2Ignored(l, key, v, teamValue, names, held(l, key)));
        continue;
      }
      winner = l; value = v;
    }
    if (winner === null) continue;
    effective.set(key, value);
    layerOf[key] = winner;
    if (policy === 'listed' && winner !== 'shared' && winner !== 'default') {
      const okey = overrideKeyOf(key);
      if (!overrides.some(o => o.key === okey && o.layer === winner)) {
        overrides.push({ key: okey, layer: winner });
        findings.push({
          rule: 'F2', source: SOURCE_OF[winner], key: okey, fatal: false,
          message: `F2 ${names[winner]}: ${key} = ${JSON.stringify(value)} (not the team's ${teamValue === undefined ? 'unset' : JSON.stringify(teamValue)}); used, and recorded in the verdict`,
        });
      }
    }
  }
  return { values: unflatten(effective), layerOf, adopted: isObj(raw.shared.pr) && raw.shared.pr.enabled !== false, names, findings, overrides };
}

/** Read an effective value by dotted key (`pr.code_validator.required`). */
export function getSetting(s: LoadedSettings, key: string): unknown {
  let cur: unknown = s.values;
  for (const p of key.split('.')) { if (!isObj(cur)) return undefined; cur = cur[p]; }
  return cur;
}
