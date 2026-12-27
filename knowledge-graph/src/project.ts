import { join, dirname, basename, resolve, relative, isAbsolute } from 'path';
import { gitBin } from './git-bin.js';
import { homedir } from 'os';
import { existsSync, readFileSync, writeFileSync, mkdirSync, realpathSync, statSync, renameSync, unlinkSync, openSync, closeSync } from 'fs';
import { writeConfigWhole, writeFileWhole } from './sync/write-file.js';
import { randomUUID } from 'crypto';
import { spawnSync } from 'child_process';
import { log } from './types.js';
import { KG_FORMAT } from './version.js';

// ============================================================
// Types
// ============================================================

export interface ProjectConfig {
  version: number;
  kg_format?: number; // team readiness R9 (KG_FORMAT of the kg that created or last raised it)
  project_id: string;
  project_name: string;
  created_at: string;
  daemon: {
    port_range_start: number;
    idle_timeout_ms: number;
  };
  overrides: Record<string, unknown>;
}

export interface ProjectInfo {
  projectId: string;
  projectName: string;
  projectDir: string;
  /**
   * The project folder inside the checkout the command started in: the linked worktree's copy when `projectDir` was
   * mapped to the main checkout, else equal to `projectDir`. Every git question (branch, diff, commits, file paths) uses it.
   */
  workDir: string;
  /** Set when `projectDir` is the main checkout's project and this is a linked worktree: the main checkout's top folder. */
  mainCheckout?: string;
  kgDir: string;
  dbPath: string;
  configPath: string;
  daemonPortFile: string;
  daemonPidFile: string;
  config: ProjectConfig;
}

export interface RegistryEntry {
  /** The project id; the registry is keyed by the project folder (F7), so the id lives in the entry. */
  id?: string;
  name: string;
  path: string;
  registered_at: string;
  last_accessed: string;
}

interface Registry {
  version: number;
  projects: Record<string, RegistryEntry>;
}

// ============================================================
// Paths
// ============================================================

const KG_DIR_NAME = '.knowledge-graph';
const REGISTRY_PATH = join(homedir(), '.knowledge-graph', 'registry.json');

// ============================================================
// Project discovery — walk up to the nearest .knowledge-graph/config.json, stop at the first .git
// ============================================================

/**
 * The project a folder belongs to (team-readiness spec section 4). Start at `startDir`, walk up,
 * and take the nearest folder that holds `.knowledge-graph/config.json`. Stop after checking the
 * first folder that holds `.git` (a folder or a file: repository root, submodule, linked worktree)
 * or the filesystem root, so a repository never borrows another repository's KG. A config that
 * does not parse is reported and ends the walk with no project: it never falls through to a parent.
 * `projectDir` is always the folder that holds `.knowledge-graph/`.
 * The generated hook helper `kg_find_dir` (scripts/setup-hooks.sh -> .claude/hooks/kg-lib.sh)
 * implements the same rule; scripts/project-root-test.ts checks that both agree.
 */
export function discoverProject(startDir: string, quiet = false): ProjectInfo | null {
  let dir = resolve(startDir);
  for (;;) {
    const configPath = join(dir, KG_DIR_NAME, 'config.json');
    if (existsSync(configPath)) {
      try {
        const config = JSON.parse(readFileSync(configPath, 'utf-8')) as ProjectConfig;
        // kg_find_dir (shell) accepts exactly one JSON object; null, an array or a scalar is no project here too.
        if (config === null || typeof config !== 'object' || Array.isArray(config)) throw new Error('config is not a JSON object');
        const mapped = mapLinkedWorktree(dir);
        if (mapped) return projectInfo(mapped.projectDir, mapped.config, dir, mapped.mainCheckout);
        if (!quiet) log(`Discovered project "${config.project_name}" at ${dir}`);
        return projectInfo(dir, config, dir);
      } catch (e) {
        log(`Warning: could not parse ${configPath}:`, e);
        return null;
      }
    }
    if (existsSync(join(dir, '.git'))) return null;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function projectInfo(projectDir: string, config: ProjectConfig, workDir: string, mainCheckout?: string): ProjectInfo {
  const kgDir = join(projectDir, KG_DIR_NAME);
  return {
    projectId: config.project_id,
    projectName: config.project_name,
    projectDir,
    workDir,
    ...(mainCheckout ? { mainCheckout } : {}),
    kgDir,
    dbPath: join(kgDir, 'data', 'knowledge'),
    configPath: join(kgDir, 'config.json'),
    daemonPortFile: join(kgDir, 'daemon.port'),
    daemonPidFile: join(kgDir, 'daemon.pid'),
    config,
  };
}

/** First line of a small file, trimmed; null when unreadable. */
function firstLine(file: string): string | null {
  try { return readFileSync(file, 'utf-8').split('\n')[0].trim(); } catch { return null; }
}

/**
 * The one value of a git `config` value text (BR-6 grammar; scripts/setup-hooks.sh kg_cfg_value is the same rule): plain
 * (cut at the first `#` or `;`, trimmed) or `"..."` (a `#` or `;` inside is part of the value, only spaces or a comment may
 * follow). Null when unreadable: empty, or holding a `\` (and a `"` in a plain value).
 */
function configValue(raw: string): string | null {
  const v = raw.trimStart();
  if (v.startsWith('"')) {
    const end = v.indexOf('"', 1);
    if (end < 0) return null;
    const inner = v.slice(1, end);
    if (!inner || inner.includes('\\')) return null;
    const tail = v.slice(end + 1).trimStart();
    return tail === '' || tail[0] === '#' || tail[0] === ';' ? inner : null;
  }
  const plain = v.replace(/[#;].*$/, '').trim();
  return !plain || /["\\]/.test(plain) ? null : plain;
}

/**
 * `core.worktree` and `bare` of a git `config` text, files only (BR-6; scripts/setup-hooks.sh kg_read_core reads the same
 * way). A section header `[core]` (any letter case, nothing else inside the brackets) opens the core section; any other
 * header closes it; a key on the header line is not seen. Inside core a key is `worktree` or `bare` (any case) with
 * `=` and a value; the last line for a key wins, even an unreadable one. `worktree` is null when absent, unreadable or
 * when an `[include]` or `[includeIf ...]` section appears anywhere (git applies includes in order). `bare` is true for
 * `true`, `yes`, `on`, `1` (any case) or a key line with no `=`.
 */
function readCoreConfig(text: string): { worktree: string | null; bare: boolean } {
  let inCore = false;
  let include = false;
  let worktree: string | null = null;
  let bare = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '').trimStart();
    if (line.startsWith('[')) {
      const close = line.indexOf(']');
      const name = close < 0 ? '' : line.slice(1, close);
      inCore = name.toLowerCase() === 'core';
      if (/^include(if)?(\s.*)?$/i.test(name)) include = true;
      continue;
    }
    if (!inCore) continue;
    const m = /^([A-Za-z][A-Za-z0-9-]*)\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key !== 'worktree' && key !== 'bare') continue;
    const rest = m[2];
    let value: string | null | undefined; // undefined: no `=`
    if (rest.startsWith('=')) value = configValue(rest.slice(1));
    else if (rest === '' || rest[0] === '#' || rest[0] === ';') value = undefined;
    else continue;
    if (key === 'worktree') worktree = value ?? null;
    else bare = value === undefined ? true : value !== null && /^(true|yes|on|1)$/i.test(value);
  }
  return { worktree: include ? null : worktree, bare };
}

/** The real path of the git folder a main checkout's `.git` (a folder, or a file `gitdir: X`) leads to; null when unreadable. */
function gitFolderOf(checkout: string): string | null {
  try {
    const dotGit = join(checkout, '.git');
    if (statSync(dotGit).isDirectory()) return realpathSync(dotGit);
    const line = firstLine(dotGit);
    if (!line || !line.startsWith('gitdir:')) return null;
    const target = line.slice('gitdir:'.length).trim();
    return target ? realpathSync(isAbsolute(target) ? target : join(checkout, target)) : null;
  } catch {
    return null;
  }
}

/**
 * The main checkout of the common git folder `commonDir` (real path): the parent of a folder named `.git`; else the
 * `core.worktree` of `<commonDir>/config` (a submodule's folder is `<super>/.git/modules/<name>`, a separate-git-dir
 * repository's is anywhere) when the file does not mark the repository bare and the folder's own `.git` leads back to
 * `commonDir`. Null otherwise.
 */
function mainCheckoutOf(commonDir: string): string | null {
  if (basename(commonDir) === '.git') return dirname(commonDir);
  const cfg = readCoreConfig(readFileSync(join(commonDir, 'config'), 'utf-8'));
  if (cfg.bare || !cfg.worktree) return null;
  const main = realpathSync(isAbsolute(cfg.worktree) ? cfg.worktree : join(commonDir, cfg.worktree));
  return gitFolderOf(main) === commonDir ? main : null;
}

/**
 * Linked worktree -> main checkout (worktree-shared KG). `dir` holds the project the walk found. Go up from it to
 * the first folder holding `.git`; when that `.git` is a FILE `gitdir: <git folder>` and the git folder holds a
 * `commondir` file (a linked worktree; a submodule's or separate-git-dir main checkout has none), the main checkout
 * comes from the common git folder (mainCheckoutOf: its parent when it is named `.git`, else `core.worktree`).
 * When the main checkout holds a parseable `.knowledge-graph/config.json` at the same path relative to the repository
 * top, that is the project. Files only (no git process). Any unreadable piece gives null: today's result, the
 * worktree's own project. scripts/setup-hooks.sh `kg_find_dir` implements the same rule.
 */
function mapLinkedWorktree(dir: string): { projectDir: string; config: ProjectConfig; mainCheckout: string } | null {
  let top = dir;
  while (!existsSync(join(top, '.git'))) {
    const parent = dirname(top);
    if (parent === top) return null;
    top = parent;
  }
  const dotGit = join(top, '.git');
  try {
    if (!statSync(dotGit).isFile()) return null;
    const line = firstLine(dotGit);
    if (!line || !line.startsWith('gitdir:')) return null;
    let gitDir = line.slice('gitdir:'.length).trim();
    if (!gitDir) return null;
    if (!isAbsolute(gitDir)) gitDir = join(top, gitDir);
    const common = firstLine(join(gitDir, 'commondir'));
    if (!common) return null;
    const mainCheckout = mainCheckoutOf(realpathSync(isAbsolute(common) ? common : join(gitDir, common)));
    if (!mainCheckout) return null;
    const projectDir = join(mainCheckout, relative(realpathSync(top), realpathSync(dir)));
    const cfgPath = join(projectDir, KG_DIR_NAME, 'config.json');
    if (!existsSync(cfgPath)) return null;
    const config = JSON.parse(readFileSync(cfgPath, 'utf-8')) as ProjectConfig;
    if (config === null || typeof config !== 'object' || Array.isArray(config)) return null;
    return { projectDir, config, mainCheckout };
  } catch {
    return null;
  }
}

/**
 * BR-8: the refusal line when a linked worktree's main checkout holds a newer `kg_format` than this kg knows
 * (an older one is raised in the main checkout as today); null otherwise.
 */
export function worktreeFormatRefusal(project: ProjectInfo | null): string | null {
  if (!project?.mainCheckout) return null;
  const fmt = project.config.kg_format;
  if (typeof fmt === 'number' && fmt > KG_FORMAT) {
    return `main checkout ${project.mainCheckout} holds kg_format ${fmt}, this kg knows ${KG_FORMAT} | fix: re-run the installer`;
  }
  return null;
}

/** The one-line refusal for `kg init`, `kg setup-hooks` and `kg setup-skills` in a mapped worktree; null elsewhere. */
export function worktreeWriteRefusal(project: ProjectInfo | null, command: string): string | null {
  if (!project?.mainCheckout) return null;
  return `kg ${command}: this folder is a linked worktree of ${project.mainCheckout}, which holds the project | fix: run it there`;
}

// ============================================================
// kg init — create .knowledge-graph/ in a directory
// ============================================================

/**
 * Append the local-only / churny paths to `<targetDir>/.gitignore` when targetDir is
 * inside a git work tree: data+cache+logs+daemon (per-machine runtime), state/
 * (volatile session-state — plan clones keyed by per-process session_id, never synced
 * by design), .conflicts.json (local conflict scratch), sync/.status.json (local sync
 * problems, team readiness section 6), and sync/manifest.json (an
 * optimization pointer whose counters + last_export_at change on every export → pure
 * git noise; import safely falls back to a full "initial import" when it is absent, so
 * the actual synced data lives in sync/chunks|edges|attachments).
 *
 * `.git` is looked for in targetDir AND every parent: a project in a subfolder of a
 * repo, or under a submodule / linked worktree (where `.git` is a file), used to get no
 * entries at all, leaving daemon.port, logs/ and state/ trackable.
 */
export function ensureGitignoreEntries(targetDir: string): void {
  let checkDir = resolve(targetDir);
  while (!existsSync(join(checkDir, '.git'))) {
    const parent = dirname(checkDir);
    if (parent === checkDir) return; // not inside a git work tree
    checkDir = parent;
  }

  const gitignorePath = join(targetDir, '.gitignore');
  const requiredEntries = [
    '.knowledge-graph/data/',
    '.knowledge-graph/cache/',
    '.knowledge-graph/logs/',
    '.knowledge-graph/state/',
    '.knowledge-graph/daemon.*',
    '.knowledge-graph/activity.log*',
    '.knowledge-graph/audit.log',
    '.knowledge-graph/sync/.conflicts.json',
    '.knowledge-graph/sync/.status.json',
    '.knowledge-graph/sync/.status.json.tmp',
    '.knowledge-graph/sync/manifest.json',
    '.knowledge-graph/.write-*.tmp',
    '.knowledge-graph/sync/**/.write-*.tmp',
    '.knowledge-graph/settings.local.json',
    '.knowledge-graph/packets/',
  ];
  const existing = existsSync(gitignorePath) ? readFileSync(gitignorePath, 'utf-8') : '';
  const missing = requiredEntries.filter(e => !existing.includes(e));
  if (missing.length > 0) {
    const prefix = existing ? existing.trimEnd() + '\n' : '';
    writeFileSync(gitignorePath, prefix + missing.join('\n') + '\n');
  }
}

/** The `kg prime` line when packets (kept on this machine, knowle-xnzgw4r) are not ignored by git. */
export const PACKETS_NOT_IGNORED_LINE = 'packets are local only but .gitignore lacks .knowledge-graph/packets/ | fix: kg init, then commit .gitignore';

/**
 * Ask git whether `.knowledge-graph/packets/` is ignored (a broader line counts). Returns the warning line only when git
 * says "not ignored" (exit 1); silent outside a git repository or on any other git error. Never edits .gitignore.
 * No time limit (dogfood item 35): a kill after 500 ms made the answer depend on machine speed (4 of 40 calls under suite load
 * printed nothing for a repository that lacks the line); `git check-ignore` reads local files only, so it ends by itself.
 */
export function packetsIgnoreWarning(projectDir: string): string | null {
  const r = spawnSync(gitBin(), ['check-ignore', '-q', '.knowledge-graph/packets/x'], { cwd: projectDir, stdio: 'ignore' });
  return r.error || r.status !== 1 ? null : PACKETS_NOT_IGNORED_LINE;
}

export function initProject(targetDir: string, name?: string, force?: boolean): ProjectInfo {
  const kgDir = join(targetDir, KG_DIR_NAME);
  const configPath = join(kgDir, 'config.json');

  if (existsSync(configPath)) {
    const existing = discoverProject(targetDir);
    if (existing && existing.projectDir === resolve(targetDir)) {
      throw new Error(`Already initialized: ${configPath}`);
    }
  }

  // Refuse a project nested inside another project of the SAME repository. The check is
  // discoverProject from the parent folder, so it stops at the same .git boundary: a target
  // that holds its own .git (repository, submodule, worktree), or whose nearest project lies
  // above its repository root, is allowed without --force.
  if (!force && !existsSync(join(resolve(targetDir), '.git'))) {
    const parent = discoverProject(dirname(resolve(targetDir)));
    if (parent) {
      throw new Error(
        `A parent directory already has a knowledge-graph project:\n` +
        `  Parent: ${parent.projectDir} (project: "${parent.projectName}")\n` +
        `  Target: ${resolve(targetDir)}\n` +
        `Creating a nested .knowledge-graph/ will shadow the parent and cause data confusion.\n` +
        `Use --force to override; kg commands run anywhere inside the parent project already use it.`
      );
    }
  }

  const projectId = randomUUID();
  const projectName = name || basename(targetDir);

  mkdirSync(join(kgDir, 'data'), { recursive: true });
  mkdirSync(join(kgDir, 'cache'), { recursive: true });
  mkdirSync(join(kgDir, 'logs'), { recursive: true });

  // Create sync directory structure for team sync via git
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  mkdirSync(join(kgDir, 'sync', 'edges'), { recursive: true });

  // Attachment content store — bytes live here (git-committed = synced with the team);
  // sync/attachments/ carries the per-sha bytes metadata JSON (wired in P3).
  mkdirSync(join(kgDir, 'attachments'), { recursive: true });
  mkdirSync(join(kgDir, 'sync', 'attachments'), { recursive: true });
  writeFileWhole(join(kgDir, 'sync', 'manifest.json'), JSON.stringify({
    format_version: 1,
    last_export_at: '',
    last_import_at: '',
    chunk_count: 0,
    edge_count: 0,
  }, null, 2) + '\n');

  const config: ProjectConfig = {
    version: 1,
    kg_format: KG_FORMAT,
    project_id: projectId,
    project_name: projectName,
    created_at: new Date().toISOString(),
    daemon: {
      port_range_start: 0,
      idle_timeout_ms: 300_000,
    },
    overrides: {},
  };

  writeConfigWhole(configPath, JSON.stringify(config, null, 2) + '\n');

  // Register in global registry
  registerProject(projectId, projectName, targetDir);

  ensureGitignoreEntries(targetDir);

  return {
    projectId,
    projectName,
    projectDir: resolve(targetDir),
    workDir: resolve(targetDir),
    kgDir,
    dbPath: join(kgDir, 'data', 'knowledge'),
    configPath,
    daemonPortFile: join(kgDir, 'daemon.port'),
    daemonPidFile: join(kgDir, 'daemon.pid'),
    config,
  };
}

// ============================================================
// Registry — global list of known projects
// ============================================================

/** The registry key of a project folder: its resolved (real) path. */
function folderKey(path: string): string {
  const abs = resolve(path);
  try { return realpathSync(abs); } catch { return abs; }
}

/**
 * Read the registry. Missing or unparseable = empty (it is rewritten whole by the next write, E-7). An old file keyed by
 * project id is re-keyed by folder here (F7): the next write saves it that way. Entries for folders that no longer exist stay.
 */
function loadRegistry(): Registry {
  if (!existsSync(REGISTRY_PATH)) {
    return { version: 1, projects: {} };
  }
  try {
    const raw = JSON.parse(readFileSync(REGISTRY_PATH, 'utf-8')) as Registry;
    if (!raw || typeof raw !== 'object' || !raw.projects || typeof raw.projects !== 'object') return { version: 1, projects: {} };
    const projects: Record<string, RegistryEntry> = {};
    for (const [key, entry] of Object.entries(raw.projects)) {
      if (!entry || typeof entry !== 'object' || typeof entry.path !== 'string') continue;
      const id = entry.id ?? key; // an old entry was keyed by its project id
      const folder = folderKey(entry.path);
      const prev = projects[folder];
      if (!prev || (prev.last_accessed ?? '') <= (entry.last_accessed ?? '')) projects[folder] = { ...entry, id, path: folder };
    }
    return { version: 1, projects };
  } catch {
    return { version: 1, projects: {} };
  }
}

/** Temp file named by pid, then rename: a reader never sees half a file, two writers never share a temp file. */
function saveRegistry(registry: Registry): void {
  mkdirSync(dirname(REGISTRY_PATH), { recursive: true });
  const tmp = `${REGISTRY_PATH}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(registry, null, 2) + '\n');
  renameSync(tmp, REGISTRY_PATH);
}

const LOCK_STALE_MS = 10_000;

/** One writer at a time (read-modify-write): an exclusive lock file, retried briefly, a stale one (dead writer) taken over. */
function withRegistryLock<T>(fn: () => T): T {
  mkdirSync(dirname(REGISTRY_PATH), { recursive: true });
  const lock = `${REGISTRY_PATH}.lock`;
  const deadline = Date.now() + 5_000;
  let held = false;
  while (!held) {
    try { closeSync(openSync(lock, 'wx')); held = true; }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') break; // cannot lock (read-only folder): write without it
      try { if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) unlinkSync(lock); } catch { /* gone */ }
      if (Date.now() > deadline) break; // never block a command on the registry
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
    }
  }
  try { return fn(); }
  finally { if (held) { try { unlinkSync(lock); } catch { /* already gone */ } } }
}

export function registerProject(projectId: string, name: string, path: string): void {
  withRegistryLock(() => {
    const registry = loadRegistry();
    const key = folderKey(path);
    const now = new Date().toISOString();
    registry.projects[key] = { id: projectId, name, path: key, registered_at: registry.projects[key]?.registered_at ?? now, last_accessed: now };
    saveRegistry(registry);
  });
}

/**
 * `kg projects prune`: drop the entries whose folder is gone (`classify` says `not_found`), under the registry lock.
 * Strict where `loadRegistry` is forgiving: that one turns an unreadable list into an empty one, and saving that would
 * delete every entry. Here a missing file is "nothing to drop"; any other read, parse or write failure throws an Error
 * that names the file, and the file is left as it was. A folder `classify` cannot judge keeps its entry.
 */
export function pruneMissingProjects(classify: (folder: string) => string): string[] {
  return withRegistryLock(() => {
    let text: string;
    try { text = readFileSync(REGISTRY_PATH, 'utf-8'); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new Error(`${REGISTRY_PATH}: ${(e as Error).message}`);
    }
    let parsed: { projects?: unknown };
    try { parsed = JSON.parse(text); }
    catch (e) { throw new Error(`${REGISTRY_PATH}: ${(e as Error).message}`); }
    if (!parsed || typeof parsed !== 'object' || !parsed.projects || typeof parsed.projects !== 'object' || Array.isArray(parsed.projects)) {
      throw new Error(`${REGISTRY_PATH}: "projects" is not an object`);
    }
    const projects = parsed.projects as Record<string, unknown>;
    const dropped: string[] = [];
    for (const [key, entry] of Object.entries(projects)) {
      const folder = entry && typeof entry === 'object' && typeof (entry as { path?: unknown }).path === 'string' ? (entry as { path: string }).path : key;
      let kind = '';
      try { kind = classify(folder); } catch { /* cannot judge: keep it */ }
      if (kind === 'not_found') { delete projects[key]; dropped.push(folder); }
    }
    if (dropped.length === 0) return dropped;
    try { saveRegistry(parsed as Registry); }
    catch (e) { throw new Error(`${REGISTRY_PATH}: ${(e as Error).message}`); }
    return dropped;
  });
}

export function updateLastAccessed(projectId: string): void {
  withRegistryLock(() => {
    const registry = loadRegistry();
    const hit = Object.values(registry.projects).find(e => e.id === projectId);
    if (hit) {
      hit.last_accessed = new Date().toISOString();
      saveRegistry(registry);
    }
  });
}

export function listProjects(): Array<{ id: string } & RegistryEntry> {
  const registry = loadRegistry();
  return Object.values(registry.projects).map(entry => ({ ...entry, id: entry.id ?? '' }));
}

export function resolveProjectById(projectId: string): ProjectInfo | null {
  const entry = Object.values(loadRegistry().projects).find(e => e.id === projectId);
  if (!entry) return null;
  return discoverProject(entry.path);
}
