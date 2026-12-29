/**
 * `kg settings set` and `unset` (spec 5 "Setting a key", Epic knowle-uwl16pz): write or remove one key of one layer's
 * file. Refuses before it writes: F1, F3, F4, F6, F7 and F8 are re-run on the layer as it would be (a finding that is already in a
 * file does not block an unrelated change), and the F2 rules are applied to the one key (a locked key outside the
 * shared file, a stricter-only key turned off elsewhere). Prints nothing; the CLI prints.
 */
import { existsSync, mkdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { homedir } from 'os';
import { writeConfigWhole } from '../sync/write-file.js';
import { OLD_NAMES, policyOf } from './config.js';
import { shownPath } from './known-settings.js';
import { namesOf, writeFindings, SECTIONS, SOURCE_OF, type Layer, type LoadOptions, type NamedFinding } from './settings.js';

export type WriteLayer = 'user' | 'shared' | 'local';
export const WRITE_LAYERS: readonly WriteLayer[] = ['local', 'shared', 'user'];

/** A change that is refused: exit 2, nothing written. The message ends with `| fix: ...`. */
export class SettingsWriteError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface WriteOptions {
  /** Folder holding `.knowledge-graph/`; null outside a project (the user layer only). */
  projectRoot: string | null;
  /** As in `LoadOptions`: refusals name the files with their full path. */
  fullPaths?: boolean;
  userFile?: string;
  env?: NodeJS.ProcessEnv;
  layer: WriteLayer;
  key: string;
}

export function layerFile(o: Pick<WriteOptions, 'projectRoot' | 'userFile' | 'layer'>): string {
  if (o.layer === 'user') return o.userFile ?? join(homedir(), '.knowledge-graph', 'knowledge.json');
  const root = o.projectRoot;
  if (!root) throw new SettingsWriteError(`no .knowledge-graph/ up to the git top level; the ${o.layer} layer lives in a project | fix: run it inside a project, or add --user`);
  return join(root, '.knowledge-graph', o.layer === 'shared' ? 'settings.json' : 'settings.local.json');
}

function checkKey(key: string): string[] {
  const parts = key.split('.');
  if (parts.length < 2 || parts.some(p => !p) || !SECTIONS.includes(parts[0])) {
    throw new SettingsWriteError(`${shownPath(parts)} is not a setting: a key starts with one of ${SECTIONS.join(', ')} and has a name after it, like pr.code_validator.required | fix: kg settings show lists the keys`);
  }
  return parts;
}

function readObject(file: string): Obj {
  if (!existsSync(file)) return {};
  let v: unknown;
  try { v = JSON.parse(readFileSync(file, 'utf-8')); } catch (e) { throw new SettingsWriteError(`${file} does not parse: ${(e as Error).message} | fix: repair the file by hand`); }
  if (!isObj(v)) throw new SettingsWriteError(`${file} is not a JSON object | fix: repair the file by hand`);
  return v;
}

function save(file: string, obj: Obj): void {
  mkdirSync(dirname(file), { recursive: true });
  writeConfigWhole(file, `${JSON.stringify(obj, null, 2)}\n`);
}

/**
 * The findings that refuse a write: each one the change adds (the layer as it would be, minus what the files already held), and each
 * finding of the written layer at the written key, below it or above it, whether it was there before or not.
 */
function newFindings(o: WriteOptions, next: Obj): string[] {
  const lo = loadOptions(o);
  // by the real names: two names that are shown alike are two findings
  const id = (f: NamedFinding): string => JSON.stringify([f.finding.rule, f.finding.source, f.names, f.finding.message]);
  const before = new Set(writeFindings(lo).map(id));
  // by the full names with dots, as the reader reads them; F3 names a place in a list as `key[0]`, which counts as the list
  const under = (key: string, above: string): boolean => key === above || key.startsWith(`${above}.`);
  const written = (f: NamedFinding): boolean => {
    const key = f.names.join('.').replace(/\[\d+\].*$/, '');
    return f.finding.source === SOURCE_OF[o.layer as Layer] && (under(key, o.key) || under(o.key, key));
  };
  return writeFindings(lo, { layer: o.layer as Layer, obj: next }).filter(f => !before.has(id(f)) || written(f)).map(f => f.finding.message);
}

const loadOptions = (o: WriteOptions): LoadOptions => ({ projectRoot: o.projectRoot, fullPaths: o.fullPaths, userFile: o.userFile, env: o.env });

/** An F7 or F8 of the file of `layer`. */
const isAt = (f: NamedFinding, layer: WriteLayer): boolean => f.finding.source === SOURCE_OF[layer as Layer] && (f.finding.rule === 'F7' || f.finding.rule === 'F8');

/** Why nothing can be written below `names`, which holds a value that is no group: its own F7 or F8 line when it has one. */
function notAGroup(o: WriteOptions, names: string[]): string {
  const own = writeFindings(loadOptions(o)).find(f => isAt(f, o.layer) && JSON.stringify(f.names) === JSON.stringify(names));
  const at = shownPath(names);
  return own ? own.finding.message : `${shownPath(o.key.split('.'))}: ${at} is not a group | fix: kg settings unset ${at} --${o.layer} first`;
}

export function setSetting(o: WriteOptions, value: unknown): { file: string } {
  const parts = checkKey(o.key);
  const renamed = OLD_NAMES[o.key];
  if (renamed?.length === 0) throw new SettingsWriteError(`${o.key} is no longer a setting: kg decides how the validator receives the diff | fix: nothing to set; kg settings unset ${o.key} removes an old line`);
  if (renamed) throw new SettingsWriteError(`${o.key} is an old name | fix: ${renamed.map(k => `kg settings set ${k} <value>`).join(' and ')}`);
  const file = layerFile(o);
  // a part named __proto__ is no name of an object: writing below it would change every object, and leave the file as it was
  const proto = parts.indexOf('__proto__');
  if (proto >= 0) throw new SettingsWriteError(`F7 ${namesOf(loadOptions(o))[o.layer]}: ${shownPath(parts.slice(0, proto + 1))} is not a setting this kg knows | fix: correct or remove it, or update kg if a newer kg wrote it`);
  const policy = policyOf(o.key);
  if (policy === 'locked' && o.layer !== 'shared') {
    throw new SettingsWriteError(`${o.key} is a locked key: only the shared file sets it, any other layer is ignored (F2) | fix: kg settings set ${o.key} '${JSON.stringify(value)}' --shared`);
  }
  if (policy === 'stricter_only' && o.layer !== 'shared' && value !== true) {
    throw new SettingsWriteError(`${o.key} is a stricter-only key: ${SOURCE_OF[o.layer]} may turn it on, never off (F2) | fix: kg settings set ${o.key} true, or change the team value with --shared`);
  }
  if (policy === 'owner_only' && o.layer !== 'shared' && value !== 'owner') {
    throw new SettingsWriteError(`${o.key} is a stricter-only key: ${SOURCE_OF[o.layer]} may set it to "owner", never to anything lower (F2) | fix: kg settings set ${o.key} '"owner"', or change the team value with --shared`);
  }
  const obj = readObject(file);
  let cur: Obj = obj;
  for (const [i, p] of parts.slice(0, -1).entries()) {
    if (!Object.hasOwn(cur, p)) cur[p] = {};
    if (!isObj(cur[p])) throw new SettingsWriteError(notAGroup(o, parts.slice(0, i + 1)));
    cur = cur[p] as Obj;
  }
  cur[parts[parts.length - 1]] = value;
  const bad = newFindings(o, obj);
  if (bad.length) throw new SettingsWriteError(bad.join('\n'));
  save(file, obj);
  return { file };
}

/** Remove the key; the emptied objects below the section go too, the section itself stays. `changed` is false when the layer did not hold the key. */
export function unsetSetting(o: WriteOptions): { file: string; changed: boolean } {
  const parts = checkKey(o.key);
  const file = layerFile(o);
  const obj = readObject(file);
  const chain: Obj[] = [obj];
  for (const p of parts.slice(0, -1)) {
    const next = (chain[chain.length - 1])[p];
    if (!isObj(next)) return { file, changed: false };
    chain.push(next);
  }
  const last = parts[parts.length - 1];
  if (!(last in chain[chain.length - 1])) return { file, changed: false };
  delete chain[chain.length - 1][last];
  for (let i = chain.length - 1; i >= 2; i--) {
    if (Object.keys(chain[i]).length === 0) delete chain[i - 1][parts[i - 1]]; else break;
  }
  save(file, obj);
  return { file, changed: true };
}
