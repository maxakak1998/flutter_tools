import { join, dirname, basename, resolve } from 'path';
import { homedir } from 'os';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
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
  kgDir: string;
  dbPath: string;
  configPath: string;
  daemonPortFile: string;
  daemonPidFile: string;
  config: ProjectConfig;
}

export interface RegistryEntry {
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
export function discoverProject(startDir: string): ProjectInfo | null {
  let dir = resolve(startDir);
  for (;;) {
    const configPath = join(dir, KG_DIR_NAME, 'config.json');
    if (existsSync(configPath)) {
      try {
        const config = JSON.parse(readFileSync(configPath, 'utf-8')) as ProjectConfig;
        // kg_find_dir (shell) accepts exactly one JSON object; null, an array or a scalar is no project here too.
        if (config === null || typeof config !== 'object' || Array.isArray(config)) throw new Error('config is not a JSON object');
        const kgDir = join(dir, KG_DIR_NAME);
        log(`Discovered project "${config.project_name}" at ${dir}`);
        return {
          projectId: config.project_id,
          projectName: config.project_name,
          projectDir: dir,
          kgDir,
          dbPath: join(kgDir, 'data', 'knowledge'),
          configPath,
          daemonPortFile: join(kgDir, 'daemon.port'),
          daemonPidFile: join(kgDir, 'daemon.pid'),
          config,
        };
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
 * says "not ignored" (exit 1); silent outside a git repository, on a timeout (500 ms) or on any other git error. Never edits .gitignore.
 */
export function packetsIgnoreWarning(projectDir: string): string | null {
  const r = spawnSync('git', ['check-ignore', '-q', '.knowledge-graph/packets/x'], { cwd: projectDir, timeout: 500, stdio: 'ignore' });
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
  writeFileSync(join(kgDir, 'sync', 'manifest.json'), JSON.stringify({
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

  writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');

  // Register in global registry
  registerProject(projectId, projectName, targetDir);

  ensureGitignoreEntries(targetDir);

  return {
    projectId,
    projectName,
    projectDir: resolve(targetDir),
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

function loadRegistry(): Registry {
  if (!existsSync(REGISTRY_PATH)) {
    return { version: 1, projects: {} };
  }
  try {
    return JSON.parse(readFileSync(REGISTRY_PATH, 'utf-8')) as Registry;
  } catch {
    return { version: 1, projects: {} };
  }
}

function saveRegistry(registry: Registry): void {
  const dir = dirname(REGISTRY_PATH);
  mkdirSync(dir, { recursive: true });
  writeFileSync(REGISTRY_PATH, JSON.stringify(registry, null, 2) + '\n');
}

export function registerProject(projectId: string, name: string, path: string): void {
  const registry = loadRegistry();
  registry.projects[projectId] = {
    name,
    path: resolve(path),
    registered_at: new Date().toISOString(),
    last_accessed: new Date().toISOString(),
  };
  saveRegistry(registry);
}

export function updateLastAccessed(projectId: string): void {
  const registry = loadRegistry();
  if (registry.projects[projectId]) {
    registry.projects[projectId].last_accessed = new Date().toISOString();
    saveRegistry(registry);
  }
}

export function listProjects(): Array<{ id: string } & RegistryEntry> {
  const registry = loadRegistry();
  return Object.entries(registry.projects).map(([id, entry]) => ({ id, ...entry }));
}

export function resolveProjectById(projectId: string): ProjectInfo | null {
  const registry = loadRegistry();
  const entry = registry.projects[projectId];
  if (!entry) return null;
  return discoverProject(entry.path);
}
