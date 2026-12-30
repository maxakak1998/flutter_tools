/**
 * The packet on disk (spec 7.1): `.knowledge-graph/state/pr/<id>/packet.json` plus one
 * file per mode file (the bead's excepted). Lookup by id or by branch; creation; and
 * openPacket, which every packet-reading command uses (C4 adds the parsed model, C5 K2).
 */
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import { takeLock } from '../activity-log.js';
import { git, diffHash, headBranch, sha256Hex } from './diff-hash.js';
import { applyEpicGoal, hasSessionGoal } from './epic-goal.js';
import { renderSkeleton, epicText } from './render.js';
import { addedOptionalSections, rolesHash, type TemplateSet } from './templates.js';
import { discoverProject, type ProjectInfo } from '../project.js';
import { loadSettings, getSetting, projectSettingsRoots, SettingsError, type LoadedSettings } from './settings.js';
import { activeTemplateSet, effectiveModes, type SetCheck } from './templates.js';

/** The person's words from the UserPromptSubmit hook record: the text (500 chars), the time, the sha256 of the whole prompt. */
export interface PersonWords { words: string; at: string; sha256: string }
export interface RelatedEntry { ref: string; relation: 'depends_on' | 'follows' | 'related'; carries: string[] }
export interface Bypass { at: string; kind: string; reason: string; command: string; diff_hash: string }
export interface Rebind { at: string; from: string; to: string; target: string; diff_hash: string; matched: boolean }
export interface PacketJson {
  schema: 'kg-pr-packet/1';
  id: string; title: string; mode: 'full';
  branch: string; origin_branch: string; origin_diff_hashes: string[]; origin_target: string; target: string;
  /** `items`: criterion id -> sha256 of its text, as the Epic read at `version`; absent in a packet opened before `kg change bead refresh` existed. */
  bead: { ref: string; version: number; content_sha256: string; items?: Record<string, string> };
  scope: string[]; related: RelatedEntry[]; claims: { id: string; text: string }[];
  template: { name: string; version: number; files: string[]; roles_hash: string };
  grounding: { kg: 'used' | 'empty' | 'unavailable'; architect_docs: string[] };
  provenance: Record<string, unknown>;
  /** The history of the code check (verdicts.jsonl) as kg left it after its last line (repeat-stop.ts); absent in a packet of an older kg. */
  check_history?: { bytes: number; sha256: string };
  change: { url: string; opened_at: string };
  /** `account_hash`: the account the last written description holds (`accountHash`); absent before the first one and in packets of an older kg. */
  handed_over: { head?: string; at: string; diff_hash: string; packet_hash: string; account_hash?: string; draft: boolean; ready: { at: string; diff_hash: string; packet_hash: string } };
  rebinds: Rebind[]; feedback_marked: string[]; gate_bypass: Bypass[];
  /** The person's declaration (Epic knowle-0579qjm): set by `kg pr new --urgent` from the hook's record, never by hand. */
  urgent?: PersonWords;
  /**
   * Autonomy mode (Epic knowle-mpwa6d9, BR-6): `kg pr new --review agent` adds the checks V1 to V5 (pr.approvals decides the stops),
   * with the model that writes the code (`author_model`, a name such as `sonnet`) so V4 can compare it with the validator's.
   */
  review_mode?: 'agent';
  author_model?: string;
  /** The person's single review before merge (`kg pr review --person`), bound to the hashes it covered. */
  review?: PersonWords & { packet_hash: string; diff_hash: string };
  /** `kg pr tick` snapshots by task id; absent in older packets (read as `{}`). */
  ticks?: Record<string, TickSnapshot>;
  /** GitLab upload answers kept by `kg change export --uploads`, one per proof file, valid while the file's sha256 is unchanged (knowle-og86vs4). */
  uploads?: { file_name: string; sha256: string; url: string; at: string }[];
  created_at: string; updated_at: string;
}

/**
 * What a tick saw: when, the diff hash, and the sha256 of the text of each item the task serves.
 * `steps_open`: the tick could not reach a daemon, so the task's step bead was not closed (rule W6); a later step sync clears it.
 */
export interface TickSnapshot { at: string; diff_hash: string; served: Record<string, string>; steps_open?: boolean }

export const PACKET_FILE = 'packet.json';
export const SLUG = /^[a-z0-9][a-z0-9._-]*$/;

export function packetsDir(kgDir: string): string { return join(kgDir, 'state', 'pr'); }

export class PacketLookupError extends Error {
  constructor(message: string, public kind: 'none' | 'ambiguous' | 'unreadable') { super(message); }
}

export function readPacket(dir: string): PacketJson {
  try { return JSON.parse(readFileSync(join(dir, PACKET_FILE), 'utf-8')) as PacketJson; }
  catch (e) { throw new PacketLookupError(`${join(dir, PACKET_FILE)} does not parse: ${(e as Error).message.split('\n')[0]} | fix: repair or restore that file, then run the command again`, 'unreadable'); }
}

export function writePacket(dir: string, p: PacketJson): void {
  p.updated_at = new Date().toISOString();
  const tmp = join(dir, `${PACKET_FILE}.${process.pid}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(p, null, 2)}\n`);
  renameSync(tmp, join(dir, PACKET_FILE)); // atomic: a reader never sees half a file
}

export const PACKET_LOCK = '.packet.lock';
const LOCK_WAIT_MS = 10_000;

/** Run `fn` while this process holds the packet's lock. `fn` never takes it again. */
export function withPacketLock<T>(dir: string, fn: () => T): T {
  const lock = join(dir, PACKET_LOCK);
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    accessSync(dir, constants.W_OK); // a missing or read-only folder is an error at once, not a wait
    if (takeLock(lock)) break;
    if (Date.now() > deadline) {
      let pid = 'unknown';
      try { pid = readFileSync(lock, 'utf-8').trim(); } catch { /* released just now */ }
      throw new Error(`packet ${basename(dir)} is locked by another kg command (process ${pid}) | fix: run the command again; if no kg command runs, delete ${lock}`);
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
  try { return fn(); } finally { rmSync(lock, { force: true }); }
}

/**
 * The one way to change an existing packet.json: under the lock, `change` gets the packet as it is on disk now and sets
 * only its own fields; `false` writes nothing. Do slow work (git, the daemon, a model, a command) before, not inside.
 */
export function updatePacket(dir: string, change: (p: PacketJson) => boolean | void): PacketJson {
  return withPacketLock(dir, () => {
    const p = readPacket(dir);
    p.mode = 'full'; // as every opened packet has it
    if (change(p) !== false) writePacket(dir, p);
    return p;
  });
}

export interface PacketEntry { id: string; dir: string; packet: PacketJson | null; error: string | null }

export function listPackets(kgDir: string): PacketEntry[] {
  const base = packetsDir(kgDir);
  if (!existsSync(base)) return [];
  return readdirSync(base).filter(n => statSync(join(base, n)).isDirectory()).sort().map(id => {
    const dir = join(base, id);
    try { return { id, dir, packet: readPacket(dir), error: null }; }
    catch (e) { return { id, dir, packet: null, error: (e as Error).message }; }
  });
}

export function currentBranch(root: string, timeoutMs?: number): string | null {
  return headBranch(root, timeoutMs) || null;
}

/** D2: one rule for every site (commit gate, the pre-edit nudge, `kg pr new`, `kg pr rebind`): a branch is a target branch when it equals any of the targets given (the setting, the packet's or the given target). */
export function isTargetBranch(branch: string, ...targets: (string | undefined)[]): boolean {
  return !!branch && targets.some(t => !!t && t === branch);
}

/** By id, else by branch (given, else current). Errors: none / ambiguous / unreadable (exit 2). */
export function findPacket(kgDir: string, root: string, o: { id?: string; branch?: string }): { dir: string; packet: PacketJson } {
  if (o.id) {
    if (!SLUG.test(o.id)) throw new PacketLookupError(`packet id "${o.id}" must be lower-case letters, digits, "-", "." or "_"`, 'none');
    const dir = join(packetsDir(kgDir), o.id);
    if (!existsSync(join(dir, PACKET_FILE))) throw new PacketLookupError(`no packet ${o.id}`, 'none');
    return { dir, packet: readPacket(dir) };
  }
  const branch = o.branch ?? currentBranch(root);
  if (!branch) throw new PacketLookupError('HEAD is detached; pass --packet ID', 'none');
  const entries = listPackets(kgDir);
  const broken = entries.filter(e => e.error);
  if (broken.length) throw new PacketLookupError(broken.map(e => e.error).join('; '), 'unreadable');
  const hits = entries.filter(e => e.packet?.branch === branch);
  if (hits.length === 0) throw new PacketLookupError(`branch ${branch} has no packet | fix: kg change new <slug> --bead <ref>`, 'none');
  if (hits.length > 1) throw new PacketLookupError(`branch ${branch} is claimed by packets ${hits.map(h => h.id).join(', ')} | fix: pass --packet ID, or delete one folder`, 'ambiguous');
  return { dir: hits[0].dir, packet: hits[0].packet as PacketJson };
}

/** The first symlink at `path` or below it (a committed link could point kg at a file outside the change), or null. */
export function firstSymlink(path: string): string | null {
  let st;
  try { st = lstatSync(path); } catch { return null; }
  if (st.isSymbolicLink()) return path;
  if (!st.isDirectory()) return null;
  for (const n of readdirSync(path)) { const hit = firstSymlink(join(path, n)); if (hit) return hit; }
  return null;
}

/** The account file's text for a packet (the set's account text, title filled), or null when the set declares no account. */
export function accountText(set: TemplateSet, title: string): string | null {
  const name = set.set.account;
  if (!name || set.texts[name] === undefined) return null;
  return set.texts[name].replace('{name}', () => title);
}

/** Write the account file into the packet when the set declares one and the packet has none; true when it was written. */
export function ensureAccountFile(o: Pick<Opened, 'set' | 'dir' | 'packet'>): boolean {
  const name = o.set.set.account;
  const text = accountText(o.set, o.packet.title);
  if (!name || text === null || existsSync(join(o.dir, `${name}.md`))) return false;
  writeFileSync(join(o.dir, `${name}.md`), text);
  return true;
}

export interface NewPacketInput {
  id: string; mode: 'full'; branch: string; target: string;
  bead: BeadRead; scope: string[]; set: TemplateSet; modeFiles: string[]; architectDocs: string[];
  /** Spec 11.1: what the generator skill found while drafting the Epic; default 'used'. */
  grounding?: PacketJson['grounding']['kg'];
  /** Write the set's short pre-filled texts (title substituted) instead of skeletons (`kg pr new --short`). */
  short?: boolean;
  /** The person's urgent declaration to record in packet.json. */
  urgent?: PersonWords;
  /** Autonomy mode: the checks V1 to V5; the author's model for rule V4. */
  reviewMode?: 'agent';
  authorModel?: string;
  /** For a refusal's hint: the folder whose local git branches a free branch name must avoid, and the given options as `kg change new` takes them (`--bead B ...`). */
  workDir?: string;
  hintOptions?: string;
}

/**
 * The Epic's criteria (acceptance criteria and business rules), in Epic order: id -> sha256 of the item text, the hash a tick
 * stores. `duplicates` lists an id that appears twice; the first text wins in `items`.
 */
export function epicCriterionHashes(set: TemplateSet, bead: BeadRead): { items: Record<string, string>; duplicates: string[] } {
  const roles = set.roles[set.set.bead];
  const parsed = parseFile(set.set.bead, epicText(roles, bead.title, bead.description), roles);
  const items: Record<string, string> = {};
  const duplicates: string[] = [];
  for (const i of parsed.items) {
    if (i.role !== 'acceptance_criteria' && i.role !== 'business_rules') continue;
    if (i.id in items) { if (!duplicates.includes(i.id)) duplicates.push(i.id); continue; }
    items[i.id] = sha256Hex(i.text);
  }
  return { items, duplicates };
}

export function createPacket(kgDir: string, input: NewPacketInput): { dir: string; packet: PacketJson; files: string[] } {
  if (!SLUG.test(input.id)) throw new PacketLookupError(`packet id "${input.id}" must be lower-case letters, digits, "-", "." or "_"`, 'none');
  const dir = join(packetsDir(kgDir), input.id);
  const state = (e: PacketEntry | undefined): string => `bead ${e?.packet?.bead.ref ?? 'unknown'}, ${e?.packet?.handed_over.at ? `handed over ${e.packet.handed_over.at.slice(0, 10)}` : 'not handed over'}`;
  if (existsSync(dir)) {
    let n = 2;
    while (existsSync(join(packetsDir(kgDir), `${input.id}-${n}`))) n++;
    throw new PacketLookupError(`packet ${input.id} exists (${state(listPackets(kgDir).find(e => e.id === input.id))}) | fix: kg change bead refresh --packet ${input.id} moves it onto the bead's current version; a new packet needs another name: kg change new ${input.id}-${n}${input.hintOptions ?? ''}`, 'ambiguous');
  }
  const packets = listPackets(kgDir);
  const claim = packets.find(e => e.packet?.branch === input.branch);
  if (claim) {
    const local = new Set(input.workDir ? git(input.workDir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/']).stdout.split('\n').filter(Boolean) : []);
    let n = 2;
    while (local.has(`${input.branch}-${n}`) || packets.some(e => e.packet?.branch === `${input.branch}-${n}`)) n++;
    throw new PacketLookupError(`branch ${input.branch} already has packet ${claim.id} (${state(claim)}) | fix: git switch -c ${input.branch}-${n}, then run kg change new there`, 'ambiguous');
  }
  const now = new Date().toISOString();
  const packet: PacketJson = {
    schema: 'kg-pr-packet/1', id: input.id, title: input.bead.title, mode: input.mode,
    branch: input.branch, origin_branch: input.branch, origin_diff_hashes: [], origin_target: input.target, target: input.target,
    bead: { ref: input.bead.ref, version: input.bead.version, content_sha256: input.bead.contentSha256, items: epicCriterionHashes(input.set, input.bead).items },
    scope: input.scope, related: [], claims: [],
    template: { name: input.set.set.name, version: input.set.set.version, files: input.modeFiles, roles_hash: rolesHash(input.set, input.modeFiles) },
    grounding: { kg: input.grounding ?? 'used', architect_docs: input.architectDocs },
    provenance: {}, change: { url: '', opened_at: '' },
    handed_over: { at: '', diff_hash: '', packet_hash: '', draft: false, ready: { at: '', diff_hash: '', packet_hash: '' } },
    rebinds: [], feedback_marked: [], gate_bypass: [], created_at: now, updated_at: now,
  };
  if (input.urgent) packet.urgent = input.urgent;
  if (input.reviewMode) { packet.review_mode = input.reviewMode; packet.author_model = input.authorModel; }
  mkdirSync(dir, { recursive: true });
  writePacket(dir, packet);
  const files: string[] = [];
  for (const name of input.modeFiles) {
    if (name === input.set.set.bead) continue;
    const short = input.short ? input.set.shortTexts?.[name] : undefined;
    writeFileSync(join(dir, `${name}.md`), short !== undefined ? short.replace('{name}', () => packet.title) : renderSkeleton(input.set.roles[name], packet.title));
    files.push(`${name}.md`);
  }
  if (ensureAccountFile({ set: input.set, dir, packet })) files.push(`${input.set.set.account}.md`);
  return { dir, packet, files };
}

export interface RebindInput {
  root: string; kgDir: string; dir: string; packet: PacketJson;
  branch: string; target?: string; remote: string;
}

/** Spec 4.1, 7.1: move a packet to another branch; only branch, target and rebinds change. */
export function rebindPacket(i: RebindInput): { packet: PacketJson; matched: boolean } {
  const claim = listPackets(i.kgDir).find(e => e.packet?.branch === i.branch && e.id !== i.packet.id);
  if (claim) throw new PacketLookupError(`branch ${i.branch} already has packet ${claim.id}`, 'ambiguous');
  const target = i.target ?? i.packet.target;
  const hash = diffHash(i.root, i.remote, target, { head: i.branch }).hash; // plain-diff-hash: a new packet has no hand-over
  let matched = false;
  const packet = updatePacket(i.dir, p => {
    matched = p.origin_diff_hashes.includes(hash);
    p.rebinds.push({ at: new Date().toISOString(), from: p.branch, to: i.branch, target, diff_hash: hash, matched });
    p.branch = i.branch;
    p.target = target;
  });
  return { packet, matched };
}

export interface RefreshInput {
  kgDir: string; dir: string; packet: PacketJson; bead: BeadRead; set: TemplateSet; modeFiles: string[];
  /** The caller's session (`kg change new` reads CLAUDE_CODE_SESSION_ID the same way); '' = no goal is written. */
  sessionId: string;
}
/** `exit` 1 = refused, nothing changed. `info` lines go to stderr. */
export interface RefreshResult { exit: 0 | 1; lines: string[]; info: string[] }

/** The ids of `ids` that `text` names as whole words: "AC-2" and "AC-2," and "AC-2." cite AC-2, "AC-20", "AC-2a", "AC-2.1" do not. */
function citedIds(text: string, ids: string[]): Set<string> {
  const out = new Set<string>();
  for (const id of ids) {
    if (new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-]|\\.\\w)`).test(text)) out.add(id);
  }
  return out;
}

/**
 * `kg change bead refresh` (Epic knowle-d3z4522): record the bead's current version, text hash and item hashes in packet.json and
 * say which criteria changed, were added or removed and which packet files cite each. Changes only packet.json's `bead` field,
 * plus the session goal (BR-9) when the version or hash moved, or when the session has none.
 */
export function refreshBead(i: RefreshInput): RefreshResult {
  const p = i.packet;
  const ref = p.bead.ref;
  const now = epicCriterionHashes(i.set, i.bead);
  const older = (onDisk: number): RefreshResult => ({ exit: 1, lines: [`packet ${p.id} is at v${onDisk} but bead ${ref} reads v${i.bead.version} | fix: run where the background program holds the bead, or kg sync import`], info: [] });
  if (p.bead.version > i.bead.version) return older(p.bead.version);
  if (now.duplicates.length) {
    return { exit: 1, lines: [`bead ${ref} has the criterion id ${now.duplicates.join(', ')} twice | fix: give each criterion of the Epic its own id, then refresh`], info: [] };
  }
  const ids = Object.keys(now.items);
  const old = p.bead.items;
  const unchanged = p.bead.version === i.bead.version && p.bead.content_sha256 === i.bead.contentSha256;
  const files = [fileDeclaring(i.set, 'requirements'), fileDeclaring(i.set, 'phases')]
    .filter((n): n is string => !!n && i.modeFiles.includes(n) && existsSync(join(i.dir, `${n}.md`)));
  const texts = files.map(n => ({ n, cited: citedIds(readFileSync(join(i.dir, `${n}.md`), 'utf-8'), [...ids, ...Object.keys(old ?? {})]) }));
  const citedBy = (id: string): string => {
    const f = texts.filter(t => t.cited.has(id)).map(t => `${t.n}.md`);
    return f.length ? `cited by ${f.join(', ')}` : 'not cited';
  };
  const lines: string[] = [];
  if (unchanged) lines.push(`packet ${p.id}: bead ${ref} already at v${i.bead.version}`);
  else if (p.bead.version === i.bead.version) lines.push(`packet ${p.id}: bead ${ref} v${i.bead.version}, text changed`);
  else lines.push(`packet ${p.id}: bead ${ref} v${p.bead.version} -> v${i.bead.version}`);
  if (old) {
    for (const id of ids) {
      if (!(id in old)) lines.push(`new: ${id} (${citedBy(id)})`);
      else if (old[id] !== now.items[id]) lines.push(`changed: ${id} (${citedBy(id)})`);
    }
    for (const id of Object.keys(old)) if (!(id in now.items)) lines.push(`removed: ${id} (${citedBy(id)})`);
  } else {
    const cited = ids.filter(id => texts.some(t => t.cited.has(id)));
    const rest = ids.filter(id => !cited.includes(id));
    if (cited.length) lines.push(`re-check (no earlier copy): ${cited.join(', ')}`);
    if (rest.length) lines.push(`not cited: ${rest.join(', ')}`);
  }
  const info: string[] = [];
  // the version on disk decides: another command may have moved the packet on since `i.packet` was read
  let newer = 0;
  if (!unchanged || !old) {
    updatePacket(i.dir, d => {
      if (d.bead.version > i.bead.version) { newer = d.bead.version; return false; }
      d.bead = { ref, version: i.bead.version, content_sha256: i.bead.contentSha256, items: now.items };
    });
  } else {
    const onDisk = readPacket(i.dir).bead.version;
    if (onDisk > i.bead.version) newer = onDisk;
  }
  if (newer) return older(newer);
  if (!unchanged || !hasSessionGoal(i.kgDir, i.sessionId)) {
    for (const l of applyEpicGoal({ kgDir: i.kgDir, sessionId: i.sessionId, bead: i.bead, set: i.set, scope: p.scope, packet: p.id })) (l.startsWith('info:') ? info : lines).push(l);
  }
  return { exit: 0, lines, info };
}

/** A command cannot go on: print `lines`, exit with `exitCode` (2 usage/config, 4 template). `lookup` = why no packet was found. */
export class OpenError extends Error {
  /** As `Opened.notes`: what the settings had to say before the command could not go on. The caller prints them. */
  notes: string[] = [];
  constructor(message: string, public exitCode: number, public lines: string[], public lookup?: PacketLookupError['kind']) { super(message); }
}

export interface OpenOptions {
  root: string; packetId?: string; branch?: string; sessionId?: string;
  userFile?: string; env?: NodeJS.ProcessEnv; check?: SetCheck; parse?: boolean;
}

export interface Opened {
  project: ProjectInfo; settings: LoadedSettings; set: TemplateSet; modes: Record<string, string[]>;
  modeFiles: string[]; dir: string; packet: PacketJson; model: PacketModel | null;
  /** F2 lines and info lines for stderr. */
  notes: string[];
}

export async function openPacket(o: OpenOptions): Promise<Opened> {
  const project = discoverProject(o.root);
  if (!project) throw new OpenError('no project', 2, ['no .knowledge-graph/ up to the git top level | fix: kg init']);
  let settings: LoadedSettings;
  try { settings = loadSettings({ ...projectSettingsRoots(project), userFile: o.userFile, env: o.env }); }
  catch (e) { if (e instanceof SettingsError) throw new OpenError(e.message, 2, [e.message]); throw e; }
  // from here on every exit carries what the settings had to say
  const notes = settings.findings.filter(f => !f.fatal).map(f => f.message);
  try { return await openLoaded(o, project, settings, notes); }
  catch (e) { if (e instanceof OpenError) e.notes = notes; throw e; }
}

async function openLoaded(o: OpenOptions, project: ProjectInfo, settings: LoadedSettings, notes: string[]): Promise<Opened> {
  const fatal = settings.findings.filter(f => f.fatal);
  if (fatal.length) throw new OpenError('settings refused', 2, fatal.map(f => f.message));
  if (!settings.adopted) throw new OpenError('not adopted', 2, ['this project has not adopted the change flow (no pr section in .knowledge-graph/settings.json) | fix: kg init']);
  const modesSetting = getSetting(settings, 'pr.gate.modes');
  const active = activeTemplateSet(project.projectDir, modesSetting, o.check);
  if (!active.set) throw new OpenError('template set unusable', 4, active.k1);
  let found: { dir: string; packet: PacketJson };
  try { found = findPacket(project.kgDir, project.workDir, { id: o.packetId, branch: o.branch }); }
  catch (e) { if (e instanceof PacketLookupError) throw new OpenError(e.message, 2, [`packet: ${e.message}`], e.kind); throw e; }
  const modes = effectiveModes(active.set, modesSetting);
  if ((found.packet.mode as string) !== 'full') {
    notes.push(`info: packet ${found.packet.id} was a hotfix packet; it now needs every file (decision 311b346c)`);
    found.packet.mode = 'full';
  }
  const opened: Opened = {
    project, settings, set: active.set, modes, modeFiles: modes.full ?? [],
    dir: found.dir, packet: found.packet, model: null, notes,
  };
  if (o.parse) {
    const now = rolesHash(active.set, found.packet.template.files);
    if (now !== found.packet.template.roles_hash) {
      // a template that only added optional sections since the packet was written still reads it (item 36)
      const found2 = addedOptionalSections(active.set, found.packet.template.files, found.packet.template.roles_hash);
      if (found2 && 'added' in found2) {
        for (const a of found2.added) notes.push(`info: K2 the template adds optional section ${a.heading} to ${a.file}; the packet was written before it`);
      } else {
        const more = found2 ? `; more than 10 optional sections: added sections not looked for` : '';
        throw new OpenError('K2', 4, [`K2 packet.json: written with roles ${found.packet.template.roles_hash.replace(/^sha256:/, '').slice(0, 12)}, the active set is ${now.replace(/^sha256:/, '').slice(0, 12)}${more} | fix: edit the files to the active templates, then set template to the output of kg change templates show --json`]);
      }
    }
    opened.model = await loadPacketModel(opened, o.sessionId);
  }
  return opened;
}

import { readBead, type BeadRead, type BeadReadResult } from './bead.js';
import { parseFile, type Item, type ParsedFile } from './roles-parse.js';
import { fileDeclaring, type ListDecl } from './templates.js';

export interface PacketModel {
  bead: BeadRead | null;
  /** By file name; the bead's file is parsed from the bead in full mode; null = absent or empty. */
  files: Record<string, ParsedFile | null>;
  items: Item[];
  byId: Map<string, Item>;
  byRole: Record<string, Item[]>;
  evidenceName: string | null;
  info: string[];
}

export function listDeclOf(set: TemplateSet, role: string): ListDecl | null {
  for (const r of Object.values(set.roles)) for (const s of r.sections ?? []) {
    if (s.role === role && s.list) return s.list;
    for (const p of s.parts ?? []) if (p.role === role && p.list) return p.list;
  }
  return null;
}

export async function loadPacketModel(o: Pick<Opened, 'project' | 'set' | 'modeFiles' | 'dir' | 'packet'>, sessionId?: string, given?: BeadReadResult): Promise<PacketModel> {
  const info: string[] = [];
  let bead: BeadRead | null = null;
  if (given || o.packet.bead.ref) {
    const r = given ?? await readBead(o.project, o.packet.bead.ref, sessionId);
    bead = r.bead;
    info.push(...r.info);
    // the text fingerprint, not the version: a write that changes only the bead's modules raises the version and nothing the packet cites (item 37)
    if (bead && bead.contentSha256 !== o.packet.bead.content_sha256) info.push('info: bead content changed since the packet was written | fix: kg change bead refresh');
  }
  const files: Record<string, ParsedFile | null> = {};
  for (const name of o.modeFiles) {
    const roles = o.set.roles[name];
    if (name === o.set.set.bead) {
      files[name] = bead ? parseFile(name, epicText(roles, bead.title, bead.description), roles) : null;
      continue;
    }
    const path = join(o.dir, `${name}.md`);
    const text = existsSync(path) ? readFileSync(path, 'utf-8') : '';
    files[name] = text.trim() ? parseFile(name, text, roles) : null;
  }
  const items: Item[] = [];
  for (const name of o.modeFiles) items.push(...(files[name]?.items ?? []));
  const byId = new Map<string, Item>();
  for (const it of items) if (!byId.has(it.id)) byId.set(it.id, it);
  const byRole: Record<string, Item[]> = {};
  for (const it of byId.values()) (byRole[it.role] ??= []).push(it);
  const ev = fileDeclaring(o.set, 'evidence_table');
  return { bead, files, items, byId, byRole, evidenceName: ev && o.modeFiles.includes(ev) ? ev : null, info };
}
