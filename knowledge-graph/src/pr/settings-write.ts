/**
 * `kg settings set` and `unset` (spec 5 "Setting a key", Epic knowle-uwl16pz): write or remove one key of one layer's
 * file. Refuses before it writes: F1, F3 and F4 are re-run on the layer as it would be (a finding that is already in a
 * file does not block an unrelated change), and the F2 rules are applied to the one key (a locked key outside the
 * shared file, a stricter-only key turned off elsewhere). Prints nothing; the CLI prints.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { homedir } from 'os';
import { OLD_NAMES, policyOf } from './config.js';
import { fatalFindings, SOURCE_OF, type Layer, type LoadOptions } from './settings.js';

export type WriteLayer = 'user' | 'shared' | 'local';
export const WRITE_LAYERS: readonly WriteLayer[] = ['local', 'shared', 'user'];
const SECTIONS = ['pr', 'agents', 'links'];

/** A change that is refused: exit 2, nothing written. The message ends with `| fix: ...`. */
export class SettingsWriteError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface WriteOptions {
  /** Folder holding `.knowledge-graph/`; null outside a project (the user layer only). */
  projectRoot: string | null;
  /** Folder whose settings.json is the shared layer (a linked worktree's own); default `projectRoot`. */
  sharedRoot?: string | null;
  userFile?: string;
  env?: NodeJS.ProcessEnv;
  layer: WriteLayer;
  key: string;
}

export function layerFile(o: Pick<WriteOptions, 'projectRoot' | 'sharedRoot' | 'userFile' | 'layer'>): string {
  if (o.layer === 'user') return o.userFile ?? join(homedir(), '.knowledge-graph', 'knowledge.json');
  const root = o.layer === 'shared' ? (o.sharedRoot ?? o.projectRoot) : o.projectRoot;
  if (!root) throw new SettingsWriteError(`no .knowledge-graph/ up to the git top level; the ${o.layer} layer lives in a project | fix: run it inside a project, or add --user`);
  return join(root, '.knowledge-graph', o.layer === 'shared' ? 'settings.json' : 'settings.local.json');
}

function checkKey(key: string): string[] {
  const parts = key.split('.');
  if (parts.length < 2 || parts.some(p => !p) || !SECTIONS.includes(parts[0])) {
    throw new SettingsWriteError(`${key} is not a setting: a key starts with one of ${SECTIONS.join(', ')} and has a name after it, like pr.code_validator.required | fix: kg settings show lists the keys`);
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
  writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`);
}

/** Only the findings the change adds: the layer as it would be, minus what the files already held. */
function newFatal(o: WriteOptions, next: Obj): string[] {
  const lo: LoadOptions = { projectRoot: o.projectRoot, sharedRoot: o.sharedRoot, userFile: o.userFile, env: o.env };
  const before = new Set(fatalFindings(lo).map(f => f.message));
  const after = fatalFindings(lo, { layer: o.layer as Layer, obj: next }).map(f => f.message);
  return after.filter(m => !before.has(m));
}

export function setSetting(o: WriteOptions, value: unknown): { file: string } {
  const parts = checkKey(o.key);
  const renamed = OLD_NAMES[o.key];
  if (renamed?.length === 0) throw new SettingsWriteError(`${o.key} is no longer a setting: kg decides how the validator receives the diff | fix: nothing to set; kg settings unset ${o.key} removes an old line`);
  if (renamed) throw new SettingsWriteError(`${o.key} is an old name | fix: ${renamed.map(k => `kg settings set ${k} <value>`).join(' and ')}`);
  const file = layerFile(o);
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
  for (const p of parts.slice(0, -1)) {
    if (cur[p] === undefined) cur[p] = {};
    if (!isObj(cur[p])) throw new SettingsWriteError(`${o.key}: ${p} holds ${JSON.stringify(cur[p])}, not an object | fix: kg settings unset <the key up to ${p}> --${o.layer} first`);
    cur = cur[p] as Obj;
  }
  cur[parts[parts.length - 1]] = value;
  const bad = newFatal(o, obj);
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
