/**
 * Module awareness (Epic knowle-nwzd3t9): the module lines of `kg goal pre-edit`.
 * Before an Edit or Write, the module that owns the file (from its path through the module patterns of the
 * architecture docs, never from what the agent says) shows as a short card the first time an actor edits in it,
 * plus one scope line when the anchored bead does not name that module. Nothing is blocked. No daemon call, no git call:
 * the docs folder, the bead's file in the sync folder and two small files in the hook marks folder are all it reads.
 */
import { createHash } from 'crypto';
import { accessSync, constants, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs';
import { join, relative, resolve } from 'path';
import type { ProjectInfo } from './project.js';
import { readBeadsFromSync } from './goal-store.js';
import { modulesOfTags } from './bead-modules.js';
import { markerDir } from './consult-push.js';
import { architectDocFolders, mapPaths, moduleYamlFiles, readModules, type ModuleInfo } from './pr/modules.js';
import { getSetting, loadSettings, projectSettingsRoots, type SettingsRoots } from './pr/settings.js';

export type PreEditMode = 'off' | 'card' | 'warn';

/** `modules.pre_edit` (shared, local, user or env layer); any value but off, card or warn reads as warn. */
export function preEditMode(roots: string | null | SettingsRoots, o: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): PreEditMode {
  try {
    const v = getSetting(loadSettings({ ...(typeof roots === 'object' && roots ? roots : { projectRoot: roots }), userFile: o.userFile, env: o.env }), 'modules.pre_edit');
    return v === 'off' || v === 'card' ? v : 'warn';
  } catch { return 'warn'; }
}

// ---- the module index: every module.yaml read again only when one changes ----

const ensureDir = (dir: string): void => { mkdirSync(dir, { recursive: true, mode: 0o700 }); };

function writeJson(path: string, value: unknown): void {
  try {
    ensureDir(join(path, '..'));
    const tmp = `${path}.${process.pid}.tmp`; // temp file + rename: a parallel hook never reads half a file
    writeFileSync(tmp, JSON.stringify(value));
    renameSync(tmp, path);
  } catch { /* a read-only folder only costs speed or the dedupe */ }
}

/** The modules of the docs folders; cached in the marks folder under a key of the module.yaml paths, sizes, mtimes, ctimes and readability. */
export function moduleIndex(root: string, folders: string[], env: NodeJS.ProcessEnv = process.env): ModuleInfo[] {
  const files = moduleYamlFiles(root, folders);
  if (files.length === 0) return [];
  const key = createHash('sha256').update(JSON.stringify(files.map(f => {
    // size and mtime catch an edit; ctime and readability catch a permission change (chmod moves neither size nor mtime)
    try { const st = statSync(f.abs); accessSync(f.abs, constants.R_OK); return [f.rel, st.size, st.mtimeMs, st.ctimeMs, 1]; } catch { return [f.rel, -1, -1, -1, 0]; }
  }))).digest('hex');
  const path = join(markerDir(env), `kg-modules-index-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`);
  try {
    const c = JSON.parse(readFileSync(path, 'utf-8')) as { key?: string; modules?: ModuleInfo[] };
    if (c.key === key && Array.isArray(c.modules)) return c.modules;
  } catch { /* no cache yet, or an unreadable one */ }
  const modules = readModules(root, folders);
  writeJson(path, { key, modules });
  return modules;
}

// ---- the record of what one actor was shown ----

interface Seen { modules: string[]; offered: string[] }

/** `kg-modules-seen-<session_id>[-<agent_id>]`, the same actor key as kg_marker_key in the generated hooks. */
export function seenFile(sessionId: string, agentId?: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(markerDir(env), `kg-modules-seen-${sessionId}${agentId ? `-${agentId}` : ''}`);
}

function readSeen(path: string): Seen {
  try {
    const r = JSON.parse(readFileSync(path, 'utf-8')) as Partial<Seen>;
    return { modules: Array.isArray(r.modules) ? r.modules.map(String) : [], offered: Array.isArray(r.offered) ? r.offered.map(String) : [] };
  } catch { return { modules: [], offered: [] }; }
}

// ---- the lines ----

const clip = (s: string, n = 200): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 3)}...` : t; };

/** The card: at most five lines (the id and name, purpose, what it does not do, its contract, its decisions). */
export function moduleCard(m: ModuleInfo): string {
  // the text under `Module:`: the id and name, then the card lines (the block adds their indent)
  const lines = [`${m.id} ${m.name}`.trimEnd()];
  if (m.purpose) lines.push(`Purpose: ${clip(m.purpose)}`);
  if (m.doesNot.length) lines.push(`Does not: ${clip(m.doesNot.join('; '))}`);
  lines.push(`Contract: ${m.contractYaml}`, `Decisions: ${m.decisionsDir}`);
  return lines.join('\n');
}

const idList = (ids: string[]): string => `[${ids.map(i => `"${i}"`).join(',')}]`;
const label = (mods: ModuleInfo[]): string => mods.map(m => `${m.id} ${m.name}`.trimEnd()).join(', ');

/**
 * The module lines for one edit, '' when there are none. `beadRef` is the anchored bead (null: none).
 * Never throws; writes the actor's record when it changed.
 */
export function moduleLines(i: {
  project: ProjectInfo; filePath: string; sessionId: string; agentId?: string; beadRef?: string | null;
  userFile?: string; env?: NodeJS.ProcessEnv;
}): string {
  return moduleItems(i).join('\n');
}

/** The same lines as separate items for `Module:` (one per card, one per scope line). */
export function moduleItems(i: {
  project: ProjectInfo; filePath: string; sessionId: string; agentId?: string; beadRef?: string | null;
  userFile?: string; env?: NodeJS.ProcessEnv;
}): string[] {
  try {
    const env = i.env ?? process.env;
    const mode = preEditMode(projectSettingsRoots(i.project), { userFile: i.userFile, env });
    if (mode === 'off') return [];
    const { workDir, kgDir } = i.project;
    const rel = relative(workDir, resolve(i.filePath)).split('\\').join('/');
    if (!rel || rel.startsWith('..')) return [];
    const settings = loadSettings({ ...projectSettingsRoots(i.project), userFile: i.userFile, env });
    const configured = getSetting(settings, 'pr.grounding.architect_docs');
    const folders = architectDocFolders(workDir, Array.isArray(configured) ? configured.map(String) : []);
    if (folders.length === 0) return [];
    const hits = mapPaths(moduleIndex(workDir, folders, env), [rel]).modules.map(r => r.module);
    if (hits.length === 0) return [];

    const path = seenFile(i.sessionId, i.agentId, env);
    const seen = readSeen(path);
    const lines: string[] = [];
    let changed = false;
    for (const m of hits) {
      if (seen.modules.includes(m.id)) continue;
      lines.push(moduleCard(m));
      seen.modules.push(m.id);
      changed = true;
    }
    if (mode === 'warn' && i.beadRef) {
      const bead = readBeadsFromSync(kgDir, [i.beadRef])?.get(i.beadRef);
      if (bead && bead.status !== 'closed') {
        const named = modulesOfTags(bead.tags);
        const ids = hits.map(m => m.id);
        if (named.length === 0) {
          if (!seen.offered.includes(i.beadRef)) {
            lines.push(`Bead ${i.beadRef} names no modules yet; ${rel} is in ${label(hits)}. To record it: issue_update {issue_ref: "${i.beadRef}", modules: ${idList(ids)}}`);
            seen.offered.push(i.beadRef);
            changed = true;
          }
        } else if (ids.some(id => !named.includes(id))) {
          const widened = [...named, ...ids.filter(id => !named.includes(id))];
          lines.push(`${rel} is in ${label(hits)}; bead ${i.beadRef} names ${named.join(', ')}. If the fix spans ${ids.filter(id => !named.includes(id)).join(', ')}: issue_update {issue_ref: "${i.beadRef}", modules: ${idList(widened)}, modules_reason: "..."}`);
        }
      }
    }
    if (changed) writeJson(path, seen);
    return lines;
  } catch { return []; }
}

/**
 * The `kg prime` line: the anchored bead's modules with their names from the module map (ids alone when the project has
 * no map or the id is not in it). '' when the bead names no modules or `modules.pre_edit` is off. Never throws.
 */
export function primeModulesLine(project: ProjectInfo, beadRef: string, tags: readonly string[], o: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): string {
  try {
    const ids = modulesOfTags(tags);
    if (ids.length === 0 || preEditMode(projectSettingsRoots(project), o) === 'off') return '';
    const env = o.env ?? process.env;
    const configured = getSetting(loadSettings({ ...projectSettingsRoots(project), userFile: o.userFile, env }), 'pr.grounding.architect_docs');
    const folders = architectDocFolders(project.workDir, Array.isArray(configured) ? configured.map(String) : []);
    const index = folders.length ? moduleIndex(project.workDir, folders, env) : [];
    return `${beadRef}: ${ids.map(id => `${id} ${index.find(m => m.id === id)?.name ?? ''}`.trimEnd()).join(', ')}`;
  } catch { return ''; }
}

/** The start item of a project with no module map (Epic knowle-8py7a86, AC-6): where to begin. */
export const NO_MAP_ITEM = 'no module map | start: architect-docs skill, then modules.coverage on';

/** The map folders that hold at least one module.yaml, with the number of modules: what `kg doctor` and `kg prime` say about the map. */
export function moduleMapSummary(root: string, configured: unknown): { modules: number; folders: string[] } {
  const folders = architectDocFolders(root, Array.isArray(configured) ? configured.map(String) : []);
  const files = moduleYamlFiles(root, folders);
  return { modules: files.length, folders: [...new Set(files.map(f => f.rel.slice(0, f.rel.lastIndexOf('/'))))] };
}

/** `NO_MAP_ITEM` when the project has no module map and `modules.pre_edit` is not off, else ''. Never throws. */
export function noMapItem(project: ProjectInfo, o: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): string {
  try {
    if (preEditMode(projectSettingsRoots(project), o) === 'off') return '';
    const configured = getSetting(loadSettings({ ...projectSettingsRoots(project), userFile: o.userFile, env: o.env ?? process.env }), 'pr.grounding.architect_docs');
    return moduleMapSummary(project.workDir, configured).modules === 0 ? NO_MAP_ITEM : '';
  } catch { return ''; }
}
