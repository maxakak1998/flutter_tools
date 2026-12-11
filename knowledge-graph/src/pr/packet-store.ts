/**
 * The packet on disk (spec 7.1): `.knowledge-graph/state/pr/<id>/packet.json` plus one
 * file per mode file (the bead's excepted). Lookup by id or by branch; creation; and
 * openPacket, which every packet-reading command uses (C4 adds the parsed model, C5 K2).
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { join, resolve, sep } from 'path';
import { git, diffHash } from './diff-hash.js';
import { renderSkeleton } from './render.js';
import { rolesHash, type TemplateSet } from './templates.js';
import { discoverProject, type ProjectInfo } from '../project.js';
import { loadSettings, getSetting, SettingsError, type LoadedSettings } from './settings.js';
import { activeTemplateSet, effectiveModes, type SetCheck } from './templates.js';

export interface RelatedEntry { ref: string; relation: 'depends_on' | 'follows' | 'related'; carries: string[] }
export interface Bypass { at: string; kind: string; reason: string; command: string; diff_hash: string }
export interface Rebind { at: string; from: string; to: string; target: string; diff_hash: string; matched: boolean }
export interface PacketJson {
  schema: 'kg-pr-packet/1';
  id: string; title: string; mode: 'full';
  branch: string; origin_branch: string; origin_diff_hashes: string[]; origin_target: string; target: string;
  bead: { ref: string; version: number; content_sha256: string };
  scope: string[]; related: RelatedEntry[]; claims: { id: string; text: string }[];
  template: { name: string; version: number; files: string[]; roles_hash: string };
  grounding: { kg: 'used' | 'empty' | 'unavailable'; architect_docs: string[] };
  provenance: Record<string, unknown>;
  change: { url: string; opened_at: string };
  handed_over: { at: string; diff_hash: string; packet_hash: string; draft: boolean; ready: { at: string; diff_hash: string; packet_hash: string } };
  rebinds: Rebind[]; feedback_marked: string[]; gate_bypass: Bypass[];
  /** `kg pr tick` snapshots by task id; absent in older packets (read as `{}`). */
  ticks?: Record<string, TickSnapshot>;
  created_at: string; updated_at: string;
}

/** What a tick saw: when, the diff hash, and the sha256 of the text of each item the task serves. */
export interface TickSnapshot { at: string; diff_hash: string; served: Record<string, string> }

export const PACKET_FILE = 'packet.json';
/** The hand-over's machine part for a project's CI (spec 7.8 step 5, 9.5). */
export const CI_DIR = 'ci';

import type { Violation } from './lint.js';

/** The fix of every problem found in a hand-over folder: it is regenerated on the author's machine. */
export const HANDOVER_FIX = "on the author's machine: kg pr export --url <address>, then commit the hand-over folder";

/** Set only by openHandover (spec 9.5): what differs when the packet comes from a hand-over folder. */
export interface HandoverParts {
  /** Found while reading the folder (B3 footer), reported before the lint rules. */
  violations: Violation[];
  /** Why the bead could not be read from the folder; '' when it could. */
  beadProblem: string;
  /** The folder holding `runs/` (the hand-over's `ci/`). */
  ledgerDir: string;
  verdictPath: string;
}
export const SLUG = /^[a-z0-9][a-z0-9._-]*$/;

export function packetsDir(kgDir: string): string { return join(kgDir, 'state', 'pr'); }

export class PacketLookupError extends Error {
  constructor(message: string, public kind: 'none' | 'ambiguous' | 'unreadable') { super(message); }
}

export function readPacket(dir: string): PacketJson {
  try { return JSON.parse(readFileSync(join(dir, PACKET_FILE), 'utf-8')) as PacketJson; }
  catch (e) { throw new PacketLookupError(`${join(dir, PACKET_FILE)} does not parse: ${(e as Error).message}`, 'unreadable'); }
}

export function writePacket(dir: string, p: PacketJson): void {
  p.updated_at = new Date().toISOString();
  const tmp = join(dir, `${PACKET_FILE}.${process.pid}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(p, null, 2)}\n`);
  renameSync(tmp, join(dir, PACKET_FILE)); // atomic: a reader never sees half a file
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
  const r = git(root, ['symbolic-ref', '--short', '-q', 'HEAD'], timeoutMs);
  return r.status === 0 ? r.stdout.trim() : null;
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
  if (hits.length === 0) throw new PacketLookupError(`branch ${branch} has no packet | fix: kg pr new <slug> --bead <ref>`, 'none');
  if (hits.length > 1) throw new PacketLookupError(`branch ${branch} is claimed by packets ${hits.map(h => h.id).join(', ')} | fix: pass --packet ID, or delete one folder`, 'ambiguous');
  return { dir: hits[0].dir, packet: hits[0].packet as PacketJson };
}

/**
 * U5a [H3]: a packet of `branch` in the TRACKED hand-over folder, for a machine whose gitignored state/pr has none
 * (a teammate, a fresh clone). Looks at `<base>/<id>/packet.json` (the mirror) and `<base>/<id>/ci/packet.json` (an
 * export), where base is pr.handover.dir when set, plus the two folders kg writes to by default.
 */
/** The first symlink at `path` or below it (a committed link could point kg at a file outside the change), or null. */
export function firstSymlink(path: string): string | null {
  let st;
  try { st = lstatSync(path); } catch { return null; }
  if (st.isSymbolicLink()) return path;
  if (!st.isDirectory()) return null;
  for (const n of readdirSync(path)) { const hit = firstSymlink(join(path, n)); if (hit) return hit; }
  return null;
}

export function findTrackedPacket(projectDir: string, settings: LoadedSettings, branch: string, timeoutMs?: number): PacketJson | null {
  return findTrackedBy(projectDir, settings, p => p.branch === branch, timeoutMs)?.packet ?? null;
}

/**
 * The tracked packet.json whose parsed packet `match` accepts; `file` is relative to the project. A folder's own
 * `<id>/packet.json` (the mirror, the newer record) wins over its `<id>/ci/packet.json` (an export): `git ls-files`
 * lists the nested file first, so the ci/ copy counts only when the root one is not tracked.
 */
export function findTrackedBy(projectDir: string, settings: LoadedSettings, match: (p: PacketJson) => boolean, timeoutMs?: number): { packet: PacketJson; file: string } | null {
  const defaults = ['.knowledge-graph/packets', '.knowledge-graph/reports'];
  const set = String(getSetting(settings, 'pr.handover.dir') ?? '').trim();
  const bases = [...defaults];
  if (set) {
    // the same rule as export's handoverFolder: the base lies under .knowledge-graph/reports (or packets)
    const abs = resolve(projectDir, set);
    if (defaults.some(d => abs === resolve(projectDir, d) || abs.startsWith(resolve(projectDir, d) + sep))) bases.unshift(set);
  }
  const listed = git(projectDir, ['ls-files', '-z', '--', ...bases], timeoutMs);
  if (listed.status !== 0) return null;
  const files = listed.stdout.split('\0').filter(Boolean);
  const tracked = new Set(files);
  for (const rel of files) {
    // <base>/<id>/packet.json or <base>/<id>/ci/packet.json, a file git tracks
    if (!/(^|\/)packet\.json$/.test(rel)) continue;
    if (/\/ci\/packet\.json$/.test(rel) && tracked.has(rel.replace(/\/ci\/packet\.json$/, '/packet.json'))) continue;
    try {
      const p = JSON.parse(readFileSync(join(projectDir, rel), 'utf-8')) as PacketJson;
      if (p && match(p)) return { packet: p, file: rel };
    } catch { /* unreadable: not a packet */ }
  }
  return null;
}

/**
 * U5b (M1 of the U1 review): the working folder `state/pr/<id>/` is gone (another machine, a fresh clone) but the
 * tracked mirror of the packet exists: copy the slot files named in `files` (the mode files minus the bead's, so no
 * EPIC.md and no Validation file), `packet.json` and the run records (`ci/runs/*.json` into `runs/`) back; never
 * the mark, never a symlink. `by` is the packet id, else the branch. Returns the info line, or null.
 */
export function restoreFromMirror(projectDir: string, kgDir: string, settings: LoadedSettings, by: { id?: string; branch?: string }, files: string[]): string | null {
  if (by.id ? existsSync(join(packetsDir(kgDir), by.id, PACKET_FILE)) : !by.branch) return null;
  const hit = findTrackedBy(projectDir, settings, p => (by.id ? p.id === by.id : p.branch === by.branch));
  if (!hit || !SLUG.test(hit.packet.id)) return null;
  const folderRel = hit.file.replace(/\/ci\/packet\.json$/, '/packet.json'); // an export-only folder keeps the slot files beside ci/
  const src = join(projectDir, folderRel, '..');
  const dest = join(packetsDir(kgDir), hit.packet.id);
  if (existsSync(join(dest, PACKET_FILE))) return null;
  const regular = (p: string): boolean => { try { return lstatSync(p).isFile(); } catch { return false; } };
  if (!regular(join(projectDir, hit.file))) return null;
  // M3 (U5c): built beside the packets and moved in at the end, so a failure never leaves a folder without packet.json
  const stage = join(kgDir, 'state', `pr-restore-${process.pid}-${hit.packet.id}`);
  try {
    rmSync(stage, { recursive: true, force: true });
    mkdirSync(stage, { recursive: true });
    for (const n of files) {
      if (regular(join(src, n))) writeFileSync(join(stage, n), readFileSync(join(src, n)));
    }
    const runs = join(src, CI_DIR, 'runs');
    if (existsSync(runs) && lstatSync(runs).isDirectory()) {
      for (const n of readdirSync(runs)) {
        if (!n.endsWith('.json') || !regular(join(runs, n))) continue;
        mkdirSync(join(stage, 'runs'), { recursive: true });
        writeFileSync(join(stage, 'runs', n), readFileSync(join(runs, n)));
      }
    }
    writeFileSync(join(stage, PACKET_FILE), readFileSync(join(projectDir, hit.file)));
    mkdirSync(packetsDir(kgDir), { recursive: true });
    rmSync(dest, { recursive: true, force: true }); // a folder without packet.json is no packet
    renameSync(stage, dest);
  } catch { rmSync(stage, { recursive: true, force: true }); return null; }
  return `info: restored ${join('state', 'pr', hit.packet.id)}/ from the tracked mirror ${folderRel.replace(/\/[^/]+$/, '')}/`;
}

export interface NewPacketInput {
  id: string; mode: 'full'; branch: string; target: string;
  bead: BeadRead; scope: string[]; set: TemplateSet; modeFiles: string[]; architectDocs: string[];
  /** Spec 11.1: what the generator skill found while drafting the Epic; default 'used'. */
  grounding?: PacketJson['grounding']['kg'];
  /** Write the set's short pre-filled texts (title substituted) instead of skeletons (`kg pr new --short`). */
  short?: boolean;
}

export function createPacket(kgDir: string, input: NewPacketInput): { dir: string; packet: PacketJson; files: string[] } {
  if (!SLUG.test(input.id)) throw new PacketLookupError(`packet id "${input.id}" must be lower-case letters, digits, "-", "." or "_"`, 'none');
  const dir = join(packetsDir(kgDir), input.id);
  if (existsSync(dir)) throw new PacketLookupError(`packet ${input.id} exists`, 'ambiguous');
  const claim = listPackets(kgDir).find(e => e.packet?.branch === input.branch);
  if (claim) throw new PacketLookupError(`branch ${input.branch} already has packet ${claim.id}`, 'ambiguous');
  const now = new Date().toISOString();
  const packet: PacketJson = {
    schema: 'kg-pr-packet/1', id: input.id, title: input.bead.title, mode: input.mode,
    branch: input.branch, origin_branch: input.branch, origin_diff_hashes: [], origin_target: input.target, target: input.target,
    bead: { ref: input.bead.ref, version: input.bead.version, content_sha256: input.bead.contentSha256 },
    scope: input.scope, related: [], claims: [],
    template: { name: input.set.set.name, version: input.set.set.version, files: input.modeFiles, roles_hash: rolesHash(input.set, input.modeFiles) },
    grounding: { kg: input.grounding ?? 'used', architect_docs: input.architectDocs },
    provenance: {}, change: { url: '', opened_at: '' },
    handed_over: { at: '', diff_hash: '', packet_hash: '', draft: false, ready: { at: '', diff_hash: '', packet_hash: '' } },
    rebinds: [], feedback_marked: [], gate_bypass: [], created_at: now, updated_at: now,
  };
  mkdirSync(dir, { recursive: true });
  writePacket(dir, packet);
  const files: string[] = [];
  for (const name of input.modeFiles) {
    if (name === input.set.set.bead) continue;
    const short = input.short ? input.set.shortTexts?.[name] : undefined;
    writeFileSync(join(dir, `${name}.md`), short !== undefined ? short.replace('{name}', () => packet.title) : renderSkeleton(input.set.roles[name], packet.title));
    files.push(`${name}.md`);
  }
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
  const p = i.packet;
  const target = i.target ?? p.target;
  const hash = diffHash(i.root, i.remote, target, { head: i.branch }).hash;
  const matched = p.origin_diff_hashes.includes(hash);
  p.rebinds.push({ at: new Date().toISOString(), from: p.branch, to: i.branch, target, diff_hash: hash, matched });
  p.branch = i.branch;
  p.target = target;
  writePacket(i.dir, p);
  return { packet: p, matched };
}

/** A command cannot go on: print `lines`, exit with `exitCode` (2 usage/config, 4 template). `lookup` = why no packet was found. */
export class OpenError extends Error {
  constructor(message: string, public exitCode: number, public lines: string[], public lookup?: PacketLookupError['kind']) { super(message); }
}

export interface OpenOptions {
  root: string; packetId?: string; branch?: string; sessionId?: string;
  userFile?: string; env?: NodeJS.ProcessEnv; check?: SetCheck; parse?: boolean;
  /** Restore a missing `state/pr/<id>/` from the tracked mirror first (todo sync, tick, abandon; U5b). */
  restore?: boolean;
}

export interface Opened {
  project: ProjectInfo; settings: LoadedSettings; set: TemplateSet; modes: Record<string, string[]>;
  modeFiles: string[]; dir: string; packet: PacketJson; model: PacketModel | null;
  /** F2 lines and info lines for stderr. */
  notes: string[];
  /** Only for a hand-over folder (kg pr lint|gate --packet-dir). */
  handover?: HandoverParts;
}

export async function openPacket(o: OpenOptions): Promise<Opened> {
  const project = discoverProject(o.root);
  if (!project) throw new OpenError('no project', 2, ['no .knowledge-graph/ up to the git top level | fix: kg init']);
  let settings: LoadedSettings;
  try { settings = loadSettings({ projectRoot: project.projectDir, userFile: o.userFile, env: o.env }); }
  catch (e) { if (e instanceof SettingsError) throw new OpenError(e.message, 2, [e.message]); throw e; }
  const fatal = settings.findings.filter(f => f.fatal);
  if (fatal.length) throw new OpenError('settings refused', 2, fatal.map(f => f.message));
  if (!settings.adopted) throw new OpenError('not adopted', 2, ['this project has not adopted the PR flow (no pr section in .knowledge-graph/settings.json) | fix: kg init']);
  const modesSetting = getSetting(settings, 'pr.gate.modes');
  const active = activeTemplateSet(project.projectDir, modesSetting, o.check);
  if (!active.set) throw new OpenError('template set unusable', 4, active.k1);
  const notes = settings.findings.map(f => f.message);
  const restoreFiles = (effectiveModes(active.set, modesSetting).full ?? []).filter(n => n !== active.set!.set.bead).map(n => `${n}.md`);
  let found: { dir: string; packet: PacketJson };
  try {
    // U5b: no working folder but a tracked mirror: restore it first (only the commands that ask for it)
    if (o.restore && o.packetId) { const r = restoreFromMirror(project.projectDir, project.kgDir, settings, { id: o.packetId }, restoreFiles); if (r) notes.push(r); }
    try { found = findPacket(project.kgDir, project.projectDir, { id: o.packetId, branch: o.branch }); }
    catch (e) {
      if (!(o.restore && !o.packetId && e instanceof PacketLookupError && e.kind === 'none')) throw e;
      const r = restoreFromMirror(project.projectDir, project.kgDir, settings, { branch: o.branch ?? currentBranch(project.projectDir) ?? undefined }, restoreFiles);
      if (!r) throw e;
      notes.push(r);
      found = findPacket(project.kgDir, project.projectDir, { branch: o.branch });
    }
  }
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
      throw new OpenError('K2', 4, [`K2 packet.json: written with roles ${found.packet.template.roles_hash.replace(/^sha256:/, '').slice(0, 12)}, the active set is ${now.replace(/^sha256:/, '').slice(0, 12)} | fix: edit the files to the active templates, then set template to the output of kg pr templates show --json`]);
    }
    opened.model = await loadPacketModel(opened, o.sessionId);
  }
  return opened;
}

import { readBead, type BeadRead, type BeadReadResult } from './bead.js';
import { parseFile, type Item, type ParsedFile } from './roles-parse.js';
import { epicText } from './render.js';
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
    if (bead && bead.version !== o.packet.bead.version) info.push(`info: bead is v${bead.version}, the packet was written against v${o.packet.bead.version}`);
    else if (bead && bead.contentSha256 !== o.packet.bead.content_sha256) info.push('info: bead content changed since the packet was written');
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
