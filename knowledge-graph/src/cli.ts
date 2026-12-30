#!/usr/bin/env node

import { join, dirname, resolve, basename, relative, sep } from 'path';
import { hookBlock, cutChars, oneLine, type HookItem } from './hook-block.js';
import { isImportingMessage } from './import-progress.js';
import { homedir } from 'os';
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  accessSync,
  statSync,
  readdirSync,
  realpathSync,
  rmSync,
  constants,
} from 'fs';
import { fileURLToPath } from 'url';
import { execSync, spawnSync } from 'child_process';
import { discoverProject, worktreeFormatRefusal, worktreeWriteRefusal, ensureGitignoreEntries, packetsIgnoreWarning, initProject, listProjects, updateLastAccessed, type ProjectInfo } from './project.js';
import { readInstallSource, formatInstalledFrom, checkUpdate } from './install-source.js';
import { ensureDaemon, pidFileOwner } from './daemon-manager.js';
import { CompactionRunningError, RepairRunningError, checkRepairMark, compactDatabase, compactMarkLine, databaseCheck, finishPending, keepPlainLimits, rebuildPaths, removeCompactLeftovers, removeCompactMark, repairAwareTimeout, writeCompactMark } from './storage/compact.js';
import { getRuntimeVersion, KG_FORMAT } from './version.js';
import { formatRefusal, initFormatRefusal, raiseProjectFormat, readProjectFormat } from './sync/kg-format.js';
import { artifactsDir, formatInstallLine, inspectProject, installArtifacts, normalizeKgCommand, readArtifactList, retireHooksInProject, forgetHookTargets, INSTALLED_REL, type ArtifactKind, type TargetReport } from './artifacts.js';
import { manifestTrackedLine, readStatus, formatStatusLines, formatConflictLines } from './sync/status.js';
import { syncConflictText } from './sync/conflict-text.js';
import { appendActivity, logTurnStop } from './activity-log.js';
import {
  loadConfig,
  applyOverrides,
  saveDefaultConfig,
  CONFIG_PATH,
  ConfigOverrides,
  KnowledgeConfig,
} from './config.js';
import { log } from './types.js';
import { runPrCli } from './pr/cli.js';
import { loadSettings as loadPrSettings, getSetting as getPrSetting, projectSettingsRoots, SettingsError as PrSettingsError } from './pr/settings.js';
import { launcherReport } from './pr/runner.js';
import { runLinksCli } from './links/cli.js';
import { runPromisesCli } from './promises-cli.js';
import { openPromises } from './promises.js';
import { runBoardCli } from './board/cli.js';
import { runProjectsCli } from './projects-cli.js';
import { closeAsks } from './approvals/close-asks.js';
import { refsPrimeLine, filesPrimeLine, fullListPrimeLine } from './links/format.js';
import { primeRelatedBlock } from './links/cache.js';
import { beadFiles } from './links/related.js';
import { linksSettings } from './links/config.js';
import { consultPush, markerDir } from './consult-push.js';
import { doubtSuffix } from './verdicts.js';
import { moduleItems, primeModulesLine, noMapItem, moduleMapSummary } from './module-awareness.js';
import { coverageOn } from './pr/module-coverage.js';
import { editFolder } from './edit-folder.js';
import { primeBlock, settingsSourceLine } from './pr/status.js';
import { approvalsLine, stopAnswer } from './approvals/hooks.js';
import { freshGoal } from './pr/epic-goal.js';
import { shellEditBlocks } from './post-shell.js';
import { localTrailerChecks } from './pr/trailer-check.js';
import { flowRequired, setupSettings } from './pr/setup.js';
import { noPacketNudge } from './pr/gate.js';
import { recordPersonPrompt, readsAsStandingRule, isSystemMessage, PERSON_RULE_LINE, PERSON_RULE_LINE_NO_GOAL } from './pr/person-prompt.js';
import { stepViewOfRef, stepLine, blockedWarning, readStepMarker, writeStepMarker, clearStepMarker, pruneStepMarkers } from './pr/steps.js';
import { parseStepRef } from './tools/step-ref.js';
import { ALL_ITEMS } from './storage/interface.js';
import { currentIssueMarker, type StateGetContextResult } from './tools/state-context.js';
import {
  readGoal,
  goalKeyFor,
  writeGoal,
  archiveGoal,
  goalMismatchLine,
  beadFamily,
  readBeadsFromSync,
  endGoalIfBeadGone,
  takeLastEnding,
  readBeadCheck,
  writeBeadCheck,
  beadCheckDue,
  beadCheckIntervalMs,
  originForCliSet,
  GOAL_NOT_CHANGED_LINE,
  listGoalSessions,
  goalItems,
  goalLineItem,
  goalOwnerLine,
  endClosedBeadGoals,
  leadGoalChangedOnly,
  goalPlain,
  namedBeads,
  staleLine,
  closeCountLine,
  noGoalOffer,
  goalDriftLine,
  goalEndedLine,
  GOAL_NOT_CHANGED_CHECK,
  goalHash,
  readInjection,
  writeInjection,
  lastContextTokens,
  shouldInjectGoal,
  goalRefreshTokens,
  type GoalRecord,
} from './goal-store.js';
import {
  fillSession,
  updateSession,
  readSession,
  listSessions,
  resolveRoot,
  actorBase,
  resolveRootDetailed,
  repairSessions,
  swapProcPointer,
  procKey,
  appendAudit,
  sessionsDir,
  cliSessionId,
} from './session-store.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ============================================================
// Argument parsing (no extra dependencies)
// ============================================================

const rawArgs = process.argv.slice(2);

interface ParsedArgs {
  command: string;
  port?: number;
  storageBackend?: string;
  dbPath?: string;
  ollamaUrl?: string;
  ollamaModel?: string;
  keepData: boolean;
  force: boolean;
  dryRun: boolean;
  help: boolean;
  version: boolean;
  positionalArgs: string[];
  domain?: string;
  category?: string;
  lifecycle?: string;
  session?: string;
  limit?: number;
  overwrite?: boolean;
  local?: boolean;
}

function parseArgs(): ParsedArgs {
  let command = '';
  let port: number | undefined;
  let storageBackend: string | undefined;
  let dbPath: string | undefined;
  let ollamaUrl: string | undefined;
  let ollamaModel: string | undefined;
  let keepData = false;
  let force = false;
  let overwrite = false;
  let local = false;
  let dryRun = false;
  let help = false;
  let version = false;
  const positionalArgs: string[] = [];
  let domain: string | undefined;
  let category: string | undefined;
  let lifecycle: string | undefined;
  let session: string | undefined;
  let limit: number | undefined;

  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    switch (arg) {
      case '--storage':
        storageBackend = rawArgs[++i];
        break;
      case '--db-path':
        dbPath = rawArgs[++i];
        break;
      case '--ollama-url':
        ollamaUrl = rawArgs[++i];
        break;
      case '--ollama-model':
        ollamaModel = rawArgs[++i];
        break;
      case '--domain':
        domain = rawArgs[++i];
        break;
      case '--category':
        category = rawArgs[++i];
        break;
      case '--lifecycle':
        lifecycle = rawArgs[++i];
        break;
      case '--session':
        session = rawArgs[++i];
        break;
      case '--limit': {
        const n = parseInt(rawArgs[++i] ?? '', 10);
        if (!isNaN(n) && n > 0) limit = n;
        break;
      }
      case '--keep-data':
        keepData = true;
        break;
      case '--dry-run':
        dryRun = true;
        break;
      case '--overwrite':
        overwrite = true;
        break;
      case '--local':
        local = true;
        break;
      case '--force':
      case '-f':
        force = true;
        break;
      case '--help':
      case '-h':
        help = true;
        break;
      case '--version':
      case '-v':
        version = true;
        break;
      default:
        if (!arg.startsWith('-')) {
          // Parse serve:PORT syntax
          if (arg.includes(':')) {
            const [cmd, portStr] = arg.split(':');
            command = cmd;
            const parsedPort = parseInt(portStr, 10);
            if (!isNaN(parsedPort) && parsedPort > 0 && parsedPort < 65536) {
              port = parsedPort;
            } else {
              console.error(`Error: Invalid port number "${portStr}". Must be between 1 and 65535.`);
              process.exit(1);
            }
          } else if (command) {
            positionalArgs.push(arg);
          } else {
            command = arg;
          }
        }
        break;
    }
  }

  return { command, port, storageBackend, dbPath, ollamaUrl, ollamaModel, keepData, force, dryRun, help, version, positionalArgs, domain, category, lifecycle, session, limit, overwrite, local };
}

// ============================================================
// Help text
// ============================================================

function printHelp(): void {
  console.log(`
knowledge-graph - Semantic knowledge base MCP server

USAGE
  knowledge-graph [command] [options]

COMMANDS
  serve[:PORT]       Start MCP server (auto-detects project, uses daemon)
                     Optionally specify port, kills existing process if needed
  stop               Stop the running daemon for the current project
  compact            Rebuild the kuzu database file to give back unused space (stops the daemon; refuses while a Claude Code session uses it)
  status             Show all registered projects and daemon status
  init [--force] [--overwrite]  Create .knowledge-graph/ here, or catch up an existing project: install or refresh the shared hooks, skills and protocol rule
  serve-standalone   Start daemon + dashboard (no MCP, standalone mode)
  setup              Write config + MCP settings
  setup-hooks [--local] [--overwrite]  Install the KG hooks (shared .claude/settings.json; --local: .claude/settings.local.json)
  remove-hooks       Remove KG enforcement hooks from current project
  setup-skills [--overwrite]  Install the KG skills at .claude/skills/<name>/SKILL.md
  remove-skills      Remove KG skills from current project
  doctor             Check dependencies (Ollama, DB, Node, daemon)
  list               List knowledge chunks (--domain, --category, --lifecycle, --limit N; default 50, prints the total when cut)
  query <topic>      Search knowledge by topic (--domain)
  issue show <ref>   Print one bead and what is linked to it
  sync status        Show sync state (chunks/edges tracked, last export/import)
  sync export        Full export to sync/ (--dry-run to preview)
  sync import        Delta import from sync/ files
  sync resolve <id> <action>  Resolve a held sync conflict (keep-local|accept-remote)
  import-memory-bank <path>   Import a flat-file memory-bank (decisionLog.md) into KG decisions
  prime [--full]     Output skill context for hook injection (SessionStart); --full or KG_PRIME_FULL=1 = full guide
  context            Auto-query KG with user prompt (UserPromptSubmit hook)
  change <sub>       The change flow: work packet, lint, gate, proof (setup|list|new|status|lint|gate|...); kg pr is the old name of kg change
  goal <subcommand>  Per-session north star: set|get|clear|list (bind/pre-edit/on-close/on-anchor are hooks)
  links <ref>|--path P|--commit SHA  Related beads: code (git), meaning, confirmed links; links confirm (terminal only)
  promises [--json] | promises set <decision id> <bead ref>...|none  Decisions whose promised work is not done; set gives a decision its work field
  board [--port N]   Read-only local web page: every bead of every KG project on this machine and what waits for you (127.0.0.1, no daemon)
  projects prune     Drop the project-list entries whose folder is gone (not the ones on a disk that is not attached)
  projects check     List the known projects whose KG files are older, missing or edited (read-only; kg init there)
  projects close-asks  Close the open approval questions the agent now decides, in every listed project
  session <subcommand>  Machine-wide session dictionary: list|show|set|repair (audit is a hook); --session <id> or CLAUDE_CODE_SESSION_ID names the caller
  logs               View recent daemon logs (last 100 entries)
  reset-db           Delete the database (all chunks, edges, embeddings)
  uninstall          Remove installed files, config, and MCP registration

OPTIONS
  --storage <backend>   Storage backend: kuzu or surreal (default: kuzu)
  --db-path <path>      Override database path
  --ollama-url <url>    Ollama API endpoint
  --ollama-model <name> Embedding model name
  --domain <name>       Filter by domain
  --category <name>     Filter by category (fact, rule, insight, question, workflow)
  --lifecycle <name>    Filter by lifecycle (hypothesis, active, validated, promoted, canonical, refuted)
  --dry-run             Preview sync export without writing files
  --keep-data           Keep database on uninstall
  --force, -f           Allow a nested project, or one in your home folder (kg init)
  --overwrite           Replace locally modified KG artifacts (kg init, kg setup-hooks, kg setup-skills)
  --local               kg setup-hooks: register in .claude/settings.local.json (not shared)
  -h, --help            Show this help
  -v, --version         Show version

CONFIG FILE
  ~/.knowledge-graph/knowledge.json

  All settings can be changed in this file. CLI flags and env vars
  override config file values. Run 'knowledge-graph setup' to create
  a default config.

  Priority: CLI flags > env vars > knowledge.json > defaults

ENVIRONMENT VARIABLES
  KNOWLEDGE_STORAGE_BACKEND  Storage backend (kuzu or surreal)
  KNOWLEDGE_DB_PATH          Database directory path
  OLLAMA_URL                 Ollama API endpoint
  OLLAMA_MODEL               Embedding model name

EXAMPLES
  knowledge-graph                         # Show help text
  knowledge-graph serve                    # Start with auto-detected project
  knowledge-graph serve:5000              # Start server on port 5000 (kill if in use)
  knowledge-graph setup                   # Create config + register MCP
  knowledge-graph doctor                  # Verify dependencies
  knowledge-graph sync status             # Show sync state
  knowledge-graph sync export             # Full export to sync/
  knowledge-graph sync export --dry-run   # Preview export without writing
  knowledge-graph import-memory-bank ./memory-bank   # Import decisionLog.md into KG
  knowledge-graph sync import             # Delta import from sync files
  knowledge-graph sync resolve abc12345 keep-local     # Keep local lifecycle
  knowledge-graph sync resolve abc12345 accept-remote  # Accept remote lifecycle
  knowledge-graph reset-db                # Wipe database, keep config
  knowledge-graph uninstall               # Remove everything
  knowledge-graph uninstall --keep-data   # Remove but keep database
`);
}

// ============================================================
// Version
// ============================================================

function printVersion(): void {
  console.log(`knowledge-graph v${getRuntimeVersion()}`);
}

// ============================================================
// Resolve config: load file → apply env vars → apply CLI flags
// ============================================================

function resolveConfig(parsed: ParsedArgs): KnowledgeConfig {
  // 1. Load from knowledge.json (merged with defaults)
  const fileConfig = loadConfig();

  // 2. Build overrides: CLI flags win over env vars
  const storageEnv = parsed.storageBackend || process.env.KNOWLEDGE_STORAGE_BACKEND || undefined;
  if (storageEnv && storageEnv !== 'kuzu' && storageEnv !== 'surreal') {
    console.error(`Error: Unknown storage backend "${storageEnv}". Valid options: kuzu, surreal`);
    process.exit(1);
  }
  const overrides: ConfigOverrides = {
    storageBackend: storageEnv as ConfigOverrides['storageBackend'],
    dbPath: parsed.dbPath || process.env.KNOWLEDGE_DB_PATH || undefined,
    ollamaUrl: parsed.ollamaUrl || process.env.OLLAMA_URL || undefined,
    ollamaModel: parsed.ollamaModel || process.env.OLLAMA_MODEL || undefined,
  };

  // 3. Apply overrides on top of file config
  return applyOverrides(fileConfig, overrides);
}

// ============================================================
// Setup command
// ============================================================

async function runSetup(parsed: ParsedArgs): Promise<void> {
  const config = resolveConfig(parsed);

  // 1. Create default knowledge.json if missing
  const configPath = saveDefaultConfig();
  console.log(`Config: ${configPath}`);

  // 2. Ensure data directory exists
  const dataDir = join(config.db.path, '..');
  mkdirSync(dataDir, { recursive: true });

  // 3. Print the user-scope registration command (team-readiness spec 7.2)
  const cliPath = join(__dirname, 'cli.js');

  console.log(`  DB path: ${config.db.path}`);
  console.log(`  Ollama: ${config.ollama.url} (model: ${config.ollama.model})`);
  console.log(`\nTo register the MCP server in Claude Code (user scope, once per machine; install.sh does it when claude is on PATH):`);
  console.log(`  claude mcp add --scope user knowledge-graph -- node ${cliPath} serve`);
  console.log(`\nEdit ~/.knowledge-graph/knowledge.json to change settings.`);
  console.log('Restart Claude Code to pick up the new MCP server.');
}

// ============================================================
// Doctor command
// ============================================================

/** Sum of the file sizes under a folder, in bytes. */
function folderBytes(dir: string): number {
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) total += folderBytes(p);
    else if (e.isFile()) total += statSync(p).size;
  }
  return total;
}

/**
 * One line per linked worktree that holds a database kg does not use there (Epic knowle-jfhfo4o). No line when the data
 * folder is the project's own after links are followed, or when kg in that worktree uses another project (or cannot read
 * its config). A delete command is printed only when no link lies between the worktree's top and the data folder (behind
 * a link, another project may use the folder) and no other working copy of the repository leads to the folder or into it
 * (flow-faults BR-8). Nothing is deleted (Epic knowle-8fcunma R-5).
 */
function leftoverWorktreeDatabases(project: ProjectInfo): string[] {
  const git = (cwd: string, ...a: string[]) => spawnSync('git', a, { cwd, encoding: 'utf-8' });
  const topRun = git(project.projectDir, 'rev-parse', '--show-toplevel');
  if (topRun.status !== 0) return [];
  const top = realpathSync(topRun.stdout.trim());
  const listed = git(top, 'worktree', 'list', '--porcelain');
  if (listed.status !== 0) return [];
  const projectDir = realpathSync(project.projectDir);
  const rel = relative(top, projectDir);
  const mine = dirname(project.dbPath);
  const myData = existsSync(mine) ? realpathSync(mine) : null;
  const lines: string[] = [];
  const copies = listed.stdout.split('\n').filter((x) => x.startsWith('worktree ')).map((x) => x.slice('worktree '.length));
  const dataIn = (copy: string): string => join(copy, rel, '.knowledge-graph', 'data');
  // git lists the main working copy first; it is not a worktree, even when the checked project lives in one.
  for (const wt of copies.slice(1)) {
    if (!existsSync(wt) || realpathSync(wt) === top) continue;
    const data = dataIn(wt);
    if (!existsSync(data)) continue;
    const real = realpathSync(data);
    if (real === myData) continue;
    const there = discoverProject(join(wt, rel), true);
    if (there ? realpathSync(there.projectDir) !== projectDir : existsSync(join(wt, rel, '.knowledge-graph', 'config.json'))) continue;
    const mb = Math.round(folderBytes(data) / 1048576);
    if (real !== join(realpathSync(wt), rel, '.knowledge-graph', 'data')) {
      lines.push(`linked database folder in a worktree: ${data} leads to ${real} (${mb} MB) | fix: check who uses that folder before you remove anything; another project may use it (kg deletes nothing)`);
      continue;
    }
    const user = copies.filter((c) => c !== wt).map(dataIn).find((d) => existsSync(d) && `${realpathSync(d)}${sep}`.startsWith(`${real}${sep}`));
    lines.push(user
      ? `database folder in a worktree that another working copy uses: ${real} (${mb} MB), reached from ${user} | fix: check who uses that folder before you remove anything (kg deletes nothing)`
      : `leftover database in a worktree: ${real} (${mb} MB) | fix: rm -rf '${real}' (the project uses the main checkout's database; kg deletes nothing)`);
  }
  return lines;
}

async function runDoctor(parsed: ParsedArgs): Promise<void> {
  const config = resolveConfig(parsed);
  // Use project-local DB path if in a project directory
  const project = discoverProject(cliStartDir());
  if (project) {
    config.db.path = project.dbPath;
  }
  // Hooks, settings and skills live beside .knowledge-graph/, not in the folder doctor runs in.
  const root = project?.projectDir ?? process.cwd();
  const checks: { name: string; status: 'ok' | 'warn' | 'fail'; detail: string }[] = [];

  // 1. Node.js version
  const nodeVersion = process.versions.node;
  const major = parseInt(nodeVersion.split('.')[0], 10);
  if (major >= 18) {
    checks.push({ name: 'Node.js', status: 'ok', detail: `v${nodeVersion}` });
  } else {
    checks.push({ name: 'Node.js', status: 'fail', detail: `v${nodeVersion} (need >= 18)` });
  }

  // 2. Config file
  if (existsSync(CONFIG_PATH)) {
    checks.push({ name: 'Config file', status: 'ok', detail: CONFIG_PATH });
  } else {
    checks.push({ name: 'Config file', status: 'warn', detail: `not found — run: knowledge-graph setup` });
  }

  // 2a. A linked worktree reads the main checkout's settings files; say so when its own copy differs (knowle-n11vnk6)
  const sourceLine = project ? settingsSourceLine(project) : null;
  if (sourceLine) checks.push({ name: 'Settings file', status: 'ok', detail: sourceLine.replace(/^settings: /, '') });

  // 2b. Team readiness R7: a per-machine manifest.json that git still tracks
  if (project) {
    const tracked = manifestTrackedLine(project.projectDir);
    if (tracked) checks.push({ name: 'Sync manifest', status: 'warn', detail: tracked });
    try { for (const d of leftoverWorktreeDatabases(project)) checks.push({ name: 'Worktree database', status: 'warn', detail: d }); }
    catch { /* a worktree list that cannot be read adds no line */ }
  }

  // 3. Ollama running
  try {
    const res = await fetch(`${config.ollama.url}/api/tags`);
    if (res.ok) {
      const data = (await res.json()) as { models?: { name: string }[] };
      checks.push({ name: 'Ollama', status: 'ok', detail: config.ollama.url });

      // 4. Model available
      const models = data.models || [];
      const hasModel = models.some((m) => m.name.startsWith(config.ollama.model));
      if (hasModel) {
        checks.push({ name: `${config.ollama.model} model`, status: 'ok', detail: 'installed' });
      } else {
        checks.push({
          name: `${config.ollama.model} model`,
          status: 'fail',
          detail: `not found — run: ollama pull ${config.ollama.model}`,
        });
      }
    } else {
      checks.push({ name: 'Ollama', status: 'fail', detail: `HTTP ${res.status}` });
      checks.push({ name: `${config.ollama.model} model`, status: 'fail', detail: 'Ollama not available' });
    }
  } catch {
    checks.push({ name: 'Ollama', status: 'fail', detail: `not reachable at ${config.ollama.url}` });
    checks.push({ name: `${config.ollama.model} model`, status: 'fail', detail: 'Ollama not available' });
  }

  // 5. DB path writable
  const dbParent = join(config.db.path, '..');
  try {
    mkdirSync(dbParent, { recursive: true });
    accessSync(dbParent, constants.W_OK);
    checks.push({ name: 'DB path', status: 'ok', detail: config.db.path });
  } catch {
    checks.push({ name: 'DB path', status: 'fail', detail: `not writable: ${config.db.path}` });
  }

  // 5b. Database size against the chunk files (item 56): a file grown by chunk rewrites is rebuilt by kg compact. Kuzu only;
  // no line when the file is not there.
  if (project && config.storage.backend === 'kuzu' && existsSync(config.db.path)) {
    try {
      const wal = `${config.db.path}.wal`;
      const bytes = statSync(config.db.path).size + (existsSync(wal) ? statSync(wal).size : 0);
      const chunkDir = join(project.kgDir, 'sync', 'chunks');
      const chunks = existsSync(chunkDir) ? readdirSync(chunkDir).filter((f) => f.endsWith('.json')).length : 0;
      checks.push({ name: 'Database', ...databaseCheck(bytes, chunks) });
    } catch (e) {
      checks.push({ name: 'Database', status: 'warn', detail: `not measured: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  // 6. Shared artifacts (team-readiness 7.1, TR4): the protocol rule, the skills, the hook scripts and their
  // registrations, each ok / stale / modified / missing against what this kg ships and installed.json records.
  const hooksDir = join(root, '.claude', 'hooks');
  const notes: string[] = [];
  if (project) {
    try {
      const rep = inspectProject(root);
      const newer = formatRefusal(rep.projectFormat);
      const fix: Record<'stale' | 'modified' | 'missing', string> = {
        stale: newer ? `update kg: ${newer}` : 'run kg init, then commit .claude/ and .knowledge-graph/installed.json',
        modified: 'kept as edited; kg init --overwrite replaces it',
        missing: 'run kg init, then commit .claude/ and .knowledge-graph/installed.json',
      };
      const summary = (items: TargetReport[], unit: string): { status: 'ok' | 'warn'; detail: string } => {
        const ok = items.filter((i) => i.state === 'ok').length;
        const parts = (['stale', 'modified', 'missing'] as const)
          .filter((s) => items.some((i) => i.state === s))
          .map((s) => `${s}: ${items.filter((i) => i.state === s).map((i) => i.target).join(', ')} (${fix[s]})`);
        return { status: parts.length > 0 ? 'warn' : 'ok', detail: `${ok}/${items.length} ${unit}${parts.length > 0 ? ` — ${parts.join('; ')}` : ''}` };
      };
      for (const r of rep.targets.filter((t) => t.kind === 'rule')) {
        checks.push({ name: 'Rule', status: r.state === 'ok' ? 'ok' : 'warn', detail: r.state === 'ok' ? `ok ${r.target}` : `${r.state} ${r.target} (${fix[r.state]})` });
      }
      const hookTargets = rep.targets.filter((t) => t.kind === 'hook');
      if (hookTargets.length > 0) checks.push({ name: 'Hooks', ...summary(hookTargets, 'scripts installed') });
      const skillTargets = rep.targets.filter((t) => t.kind === 'skill');
      if (skillTargets.length > 0) checks.push({ name: 'Skills', ...summary(skillTargets, 'installed') });
      const reg = rep.targets.find((t) => t.kind === 'registrations');
      if (reg) {
        const where = {
          shared: 'shared (.claude/settings.json)',
          local: 'local only (.claude/settings.local.json): teammates get none — run kg init',
          both: `both settings files: KG hooks run twice — run kg init in ${root}`,
          none: 'none',
        }[rep.where];
        checks.push({
          name: 'Hook registrations',
          status: reg.state === 'ok' && rep.where === 'shared' ? 'ok' : 'warn',
          detail: `${reg.state}, ${where}${reg.state === 'ok' ? '' : ` (${fix[reg.state]})`}`,
        });
      }
      notes.push(...rep.notes);
    } catch (e) {
      checks.push({ name: 'Artifacts', status: 'warn', detail: `not checked: ${e instanceof Error ? e.message : String(e)}` });
    }
  } else {
    checks.push({ name: 'Artifacts', status: 'warn', detail: 'no project here — run kg init in the project root; in a linked git worktree do not run kg init: make a real .knowledge-graph folder at the same place as in the main checkout and copy config.json from the main checkout\'s .knowledge-graph into it' });
  }

  // 6b and 6c read the hooks of BOTH settings files (TR4: shared since kg init, local on older setups),
  // with kg-run.sh wrapper commands read back as the kg command they run.
  const settingsFiles: { rel: string; data: any }[] = [];
  const unreadable: string[] = [];
  for (const rel of ['.claude/settings.json', '.claude/settings.local.json']) {
    const p = join(root, rel);
    if (!existsSync(p)) continue;
    try { settingsFiles.push({ rel, data: JSON.parse(readFileSync(p, 'utf-8')) }); } catch { unreadable.push(rel); }
  }
  if (unreadable.length > 0) checks.push({ name: 'Settings files', status: 'warn', detail: `could not parse ${unreadable.join(', ')}` });
  const settings: { hooks: Record<string, { matcher?: string; hooks?: { command?: string }[] }[]> } = { hooks: {} };
  for (const f of settingsFiles) {
    for (const [event, entries] of Object.entries((f.data?.hooks ?? {}) as Record<string, any[]>)) {
      for (const e of Array.isArray(entries) ? entries : []) {
        (settings.hooks[event] ??= []).push({
          ...e,
          hooks: (e?.hooks ?? []).map((h: { command?: string }) => ({ ...h, command: typeof h?.command === 'string' ? normalizeKgCommand(h.command) : h?.command })),
        });
      }
    }
  }
  const hasSettings = settingsFiles.length > 0;

  // 6c. CLI hook registrations (kg prime on SessionStart, kg context on UserPromptSubmit)
  // NOTE: PreCompact is intentionally NOT wired — a PreCompact hook's output never
  // reaches the model (the AI has stopped). Compaction recovery happens at
  // SessionStart(source=compact) inside runPrime. Do NOT re-add a PreCompact entry.
  if (hasSettings) {
    try {
      const expectedCliHooks: { event: string; command: string }[] = [
        { event: 'SessionStart', command: 'kg prime' },
        { event: 'UserPromptSubmit', command: 'kg context' },
      ];
      const registered = expectedCliHooks.filter(({ event, command }) => {
        const entries = settings?.hooks?.[event] ?? [];
        return entries.some((entry: { hooks?: { command?: string }[] }) =>
          entry.hooks?.some((h: { command?: string }) => h.command === command)
        );
      });
      if (registered.length === expectedCliHooks.length) {
        checks.push({ name: 'CLI hooks', status: 'ok', detail: `${registered.length}/${expectedCliHooks.length} registered (prime, context)` });
      } else if (registered.length === 0) {
        checks.push({ name: 'CLI hooks', status: 'warn', detail: `not registered — run: kg setup-hooks` });
      } else {
        const missing = expectedCliHooks
          .filter(({ event, command }) => !registered.some(r => r.event === event && r.command === command))
          .map(({ event, command }) => `${command}@${event}`);
        checks.push({ name: 'CLI hooks', status: 'warn', detail: `${registered.length}/${expectedCliHooks.length} — missing: ${missing.join(', ')}. Run: kg setup-hooks` });
      }

      const expectedGateHooks: { event: string; matcher: string; command: string }[] = [
        // Goal (per-session north star) hooks
        { event: 'PreToolUse', matcher: 'Edit|Write', command: 'kg goal pre-edit' },
        { event: 'PostToolUse', matcher: 'Bash', command: 'kg goal post-shell' },
        { event: 'PostToolUse', matcher: 'ExitPlanMode', command: '.claude/hooks/kg-nudge-plan-capture.sh' },
        { event: 'PostToolUse', matcher: 'Agent|Task', command: '.claude/hooks/kg-nudge-subagent-learning.sh' },
        { event: 'SubagentStart', matcher: '', command: '.claude/hooks/kg-nudge-subagent-learning.sh' },
        // session audit and the goal jobs (bind, on-close, on-anchor), one registration
        { event: 'PostToolUse', matcher: 'mcp__knowledge-graph__.*', command: 'kg hook post-tool' },
        // PR-flow gate (PR spec 9.4)
        { event: 'PreToolUse', matcher: 'Bash', command: '.claude/hooks/kg-pr-gate.sh' },
      ];
      // Match by suffix so a command resolves whether it is bare
      // (".claude/hooks/x.sh") or CWD-anchored ("\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/x.sh").
      const cmdMatches = (actual: string | undefined, expected: string) =>
        actual === expected || (actual?.endsWith(expected) ?? false);
      const registeredGateHooks = expectedGateHooks.filter(({ event, matcher, command }) => {
        const entries = settings?.hooks?.[event] ?? [];
        return entries.some((entry: { matcher?: string; hooks?: { command?: string }[] }) =>
          entry.matcher === matcher && entry.hooks?.some((h: { command?: string }) => cmdMatches(h.command, command))
        );
      });
      if (registeredGateHooks.length === expectedGateHooks.length) {
        checks.push({ name: 'Gate hooks', status: 'ok', detail: `${registeredGateHooks.length}/${expectedGateHooks.length} registered (goal and KG block before edits)` });
      } else if (registeredGateHooks.length === 0) {
        checks.push({ name: 'Gate hooks', status: 'warn', detail: `not registered — run: kg setup-hooks` });
      } else {
        const missing = expectedGateHooks
          .filter(({ event, matcher, command }) => !registeredGateHooks.some(r => r.event === event && r.matcher === matcher && r.command === command))
          .map(({ event, matcher, command }) => `${command}@${event}:${matcher}`);
        checks.push({ name: 'Gate hooks', status: 'warn', detail: `${registeredGateHooks.length}/${expectedGateHooks.length} — missing: ${missing.join(', ')}. Run: kg setup-hooks` });
      }
    } catch { /* ignore parse errors — already caught in 6b */ }
  }

  // 6c-bis. Nudges must reach the model (workflow-tools spec F1): stderr of an exit-0 hook is
  // never shown to Claude, only hookSpecificOutput.additionalContext is.
  const nudgeScripts = ['kg-nudge-plan-capture.sh', 'kg-nudge-subagent-learning.sh'];
  const installedNudges = nudgeScripts.filter((n) => existsSync(join(hooksDir, n)));
  const invisible = installedNudges.filter((n) => !readFileSync(join(hooksDir, n), 'utf-8').includes('additionalContext'));
  if (invisible.length > 0) {
    checks.push({ name: 'Nudges', status: 'warn', detail: `nudge invisible: ${invisible.join(', ')} (stderr only) — run: kg setup-hooks` });
  } else if (installedNudges.length > 0) {
    checks.push({ name: 'Nudges', status: 'ok', detail: `reach the model (additionalContext): ${installedNudges.length}/${nudgeScripts.length}` });
  }

  // 6e. Settings and launchers (PR spec 4.1, 5.2): the F lines, the settings not at their built-in default with
  // their layer, each launcher and whether its program is on PATH, and each step's runner in an adopted project.
  try {
    const ps = loadPrSettings(project ? projectSettingsRoots(project) : { projectRoot: null });
    for (const f of ps.findings) checks.push({ name: `Settings ${f.rule}`, status: f.fatal ? 'fail' : 'warn', detail: f.message });
    const own = Object.keys(ps.layerOf).filter(k => ps.layerOf[k] !== 'default').sort();
    const defaults = Object.keys(ps.layerOf).length - own.length;
    checks.push({ name: 'Settings', status: 'ok', detail: `${own.map(k => `${k} (${ps.layerOf[k]})`).join(', ') || 'none set'}; ${defaults} at their built-in default (kg settings show lists every key)` });
    for (const l of launcherReport(ps, { adopted: ps.adopted, cwd: root })) checks.push({ name: l.name, status: l.ok ? 'ok' : 'warn', detail: l.detail });
    // U5a: judged only once the work-loop kg init ran here (kg-work recorded); before that nothing is said.
    if (project && flowRequired(project.projectDir)) {
      checks.push(ps.adopted
        ? { name: 'change flow', status: 'ok', detail: 'the pr section is in .knowledge-graph/settings.json' }
        : { name: 'change flow', status: 'fail', detail: 'no pr section in .knowledge-graph/settings.json | fix: kg init' });
    } else if (project && !ps.adopted) {
      // dogfood item 7: before kg-work is recorded nothing was said, so a project could run for weeks without the flow unnoticed
      checks.push({ name: 'change flow', status: 'warn', detail: 'off: no pr section in .knowledge-graph/settings.json | to turn it on: kg init' });
    }
    if (project) {
      const map = moduleMapSummary(project.workDir, getPrSetting(ps, 'pr.grounding.architect_docs'));
      checks.push(map.modules === 0
        ? { name: 'Module map', status: 'warn', detail: 'none | start one with the architect-docs skill (docs/<map>/arch-kit.yaml with check.ownership, one M<nn>-<name>/module.yaml with owns per module), then set modules.coverage on in ' + ps.names.shared }
        : { name: 'Module map', status: 'ok', detail: `${map.modules} modules in ${map.folders.join(', ')}, coverage ${coverageOn(ps) ? 'on' : 'off'}` });
    }
  } catch (e) {
    checks.push({ name: 'Settings', status: 'fail', detail: e instanceof PrSettingsError ? e.message : `could not be read: ${(e as Error).message}` });
  }

  // 7. Log file
  if (project) {
    const logFile = join(project.kgDir, 'logs', 'daemon.log');
    if (existsSync(logFile)) {
      const logSize = statSync(logFile).size;
      const sizeKB = Math.round(logSize / 1024);
      const rotated = [1, 2, 3].filter(i => existsSync(logFile + '.' + i)).length;
      checks.push({ name: 'Logs', status: 'ok', detail: `${sizeKB}KB, ${rotated} rotated` });
    } else {
      checks.push({ name: 'Logs', status: 'warn', detail: 'no log file yet — start the daemon to create logs' });
    }
  }

  // 8. Where this kg came from (release channel): warnings only, never a failure.
  const installSource = readInstallSource();
  checks.push(formatInstalledFrom(installSource));
  const update = await checkUpdate(installSource);
  if (update) checks.push(update);

  // Print results
  console.log('\nknowledge-graph doctor\n');
  if (project) {
    console.log(`  Project: ${project.projectName} (${project.projectDir})\n`);
    if (resolve(cliStartDir()) !== project.projectDir) {
      // Claude Code reads .claude/settings*.json only from the session's start folder (spec 4, O10).
      console.log(`  Note: start Claude Code in ${project.projectDir} for the project hooks to load\n`);
    }
  } else {
    console.log(`  Project: none found from ${cliStartDir()} (looked up to the first .git); checking this folder\n`);
  }
  const statusIcon = { ok: '\u2713', warn: '!', fail: '\u2717' };
  const statusColor = { ok: '\x1b[32m', warn: '\x1b[33m', fail: '\x1b[31m' };
  const reset = '\x1b[0m';

  for (const check of checks) {
    const icon = statusIcon[check.status];
    const color = statusColor[check.status];
    console.log(`  ${color}${icon}${reset} ${check.name}: ${check.detail}`);
  }
  for (const note of notes) console.log(`  note: ${note}`);

  const failures = checks.filter((c) => c.status === 'fail');
  if (failures.length > 0) {
    console.log(`\n${failures.length} issue(s) found. Fix them before starting the server.`);
    process.exit(1);
  } else {
    console.log('\nAll checks passed!');
  }
}

// ============================================================
// Reset DB command
// ============================================================

async function runResetDb(parsed: ParsedArgs): Promise<void> {
  // Use project-local DB if in a project directory, else fall back to global
  const project = discoverProject(cliStartDir());
  let dbPath: string;
  if (project) {
    dbPath = project.dbPath;
  } else {
    const config = resolveConfig(parsed);
    dbPath = config.db.path;
  }

  console.log('\nknowledge-graph reset-db\n');
  if (project) {
    console.log(`  Project:  ${project.projectName}`);
  }
  console.log(`  Database: ${dbPath}`);

  // Nothing is removed or stopped while another kg process repairs the database
  const endOnRepair = (): void => {
    try { checkRepairMark(dbPath); }
    catch (e) { if (e instanceof RepairRunningError) { console.error(e.message); process.exit(1); } throw e; }
  };
  endOnRepair();

  // Stop daemon / servers that hold the DB lock
  let daemonPid = 0;
  if (project) {
    const stop = await stopProjectDaemon(project);
    if (stop.result === 'unknown') { console.error('not removed: the daemon did not stop'); process.exit(1); }
    daemonPid = stop.pid;
  }
  killExistingServers(dbPath);
  // A daemon goes on for a while after its shutdown, and a repair may begin then: wait for its end and ask again
  if (daemonPid > 0 && !(await ended(daemonPid))) { console.error('not removed: the daemon did not stop'); process.exit(1); }
  endOnRepair();

  // The order matters when the command is killed in the middle: the swap mark first and the new file next, so no later
  // open puts that file in place; the log before the database, so a new database never gets changes of the old log
  const walPath = dbPath + '.wal';
  const { rmSync } = await import('fs');
  let removed = false;
  const [repairMark, swapMark, newFile, ...rest] = rebuildPaths(dbPath);
  for (const p of [swapMark, newFile, walPath, dbPath, repairMark, ...rest]) {
    if (!existsSync(p)) continue;
    rmSync(p, { recursive: true, force: true });
    console.log(`  Removed ${p}`);
    removed = true;
  }
  // The sync base map belongs to the database (team readiness, index decision 1)
  const basePath = dbPath + '.synced.json';
  if (existsSync(basePath)) {
    rmSync(basePath, { force: true });
    console.log(`  Removed ${basePath}`);
    removed = true;
  }

  // Attachment content store + bytes-metadata sync dir. Without this, a fresh
  // serve re-imports sync/attachments/*.json and resurrects orphaned bytes
  // (the DB is gone but the on-disk evidence is not).
  if (project) {
    const attachDir = join(project.kgDir, 'attachments');
    const syncAttachDir = join(project.kgDir, 'sync', 'attachments');
    if (existsSync(attachDir)) {
      rmSync(attachDir, { recursive: true, force: true });
      console.log(`  Removed ${attachDir}`);
      removed = true;
    }
    if (existsSync(syncAttachDir)) {
      rmSync(syncAttachDir, { recursive: true, force: true });
      console.log(`  Removed ${syncAttachDir}`);
      removed = true;
    }
  }

  if (removed) {
    console.log('\nDatabase deleted. A fresh DB will be created on next serve.\n');
  } else {
    console.log('\nNo database found. Nothing to delete.\n');
  }
}

// ============================================================
// Uninstall command
// ============================================================

async function runUninstall(parsed: ParsedArgs): Promise<void> {
  const kgHome = join(homedir(), '.knowledge-graph');

  console.log('\nknowledge-graph uninstall\n');

  // 1. Remove MCP config from ~/.claude/settings.json
  const settingsPath = join(homedir(), '.claude', 'settings.json');
  if (existsSync(settingsPath)) {
    try {
      const settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
      if (settings.mcpServers?.['knowledge-graph']) {
        delete settings.mcpServers['knowledge-graph'];
        writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
        console.log('  Removed MCP config from ~/.claude/settings.json');
      }
    } catch {
      console.error('  Warning: Could not update ~/.claude/settings.json');
    }
  }

  // 2. Remove symlink from PATH
  const symlinkPaths = [
    '/usr/local/bin/knowledge-graph',
    '/usr/local/bin/kg',
    '/usr/local/bin/kp',
    join(homedir(), '.local', 'bin', 'knowledge-graph'),
    join(homedir(), '.local', 'bin', 'kg'),
  ];
  for (const linkPath of symlinkPaths) {
    if (existsSync(linkPath)) {
      try {
        const { unlinkSync } = await import('fs');
        unlinkSync(linkPath);
        console.log(`  Removed symlink ${linkPath}`);
      } catch {
        console.error(`  Warning: Could not remove ${linkPath} (try with sudo)`);
      }
    }
  }

  // 3. Remove installed source
  const srcDir = join(kgHome, 'src');
  if (existsSync(srcDir)) {
    const { rmSync } = await import('fs');
    rmSync(srcDir, { recursive: true, force: true });
    console.log('  Removed ~/.knowledge-graph/src/');
  }

  // 4. Remove data (unless --keep-data)
  if (parsed.keepData) {
    console.log('  Kept database at ~/.knowledge-graph/data/ (--keep-data)');
    // Remove config but keep data
    const configFile = join(kgHome, 'knowledge.json');
    if (existsSync(configFile)) {
      const { unlinkSync } = await import('fs');
      unlinkSync(configFile);
      console.log('  Removed ~/.knowledge-graph/knowledge.json');
    }
  } else {
    if (existsSync(kgHome)) {
      const { rmSync } = await import('fs');
      rmSync(kgHome, { recursive: true, force: true });
      console.log('  Removed ~/.knowledge-graph/ (config + database)');
    }
  }

  console.log('\nUninstall complete. Restart Claude Code to remove the MCP server.\n');
}

// ============================================================
// Kill process on specific port
// ============================================================

function killProcessOnPort(port: number): void {
  try {
    // Find process using the port
    const lsofResult = execSync(
      `lsof -i :${port} 2>/dev/null | grep LISTEN | awk '{print $2}' | head -1 || true`,
      { encoding: 'utf-8', timeout: 3000 },
    ).trim();

    if (!lsofResult) {
      log(`Port ${port} is available`);
      return;
    }

    const pid = parseInt(lsofResult, 10);
    if (!pid || pid === process.pid) {
      return;
    }

    try {
      // Get process info before killing
      const cmdline = execSync(`ps -p ${pid} -o comm=,args= 2>/dev/null`, {
        encoding: 'utf-8',
        timeout: 3000,
      }).trim();

      log(`Killing existing process on port ${port} (PID: ${pid})`);
      process.kill(pid, 'SIGTERM');

      // Wait for process to terminate
      let attempts = 0;
      while (attempts < 10) {
        try {
          process.kill(pid, 0); // Check if process still exists
          execSync('sleep 0.1');
          attempts++;
        } catch {
          // Process no longer exists
          break;
        }
      }

      // Force kill if still alive
      try {
        process.kill(pid, 0);
        log(`Force killing PID ${pid}`);
        process.kill(pid, 'SIGKILL');
        execSync('sleep 0.2');
      } catch {
        // Already dead
      }
    } catch {
      // Failed to get process info or kill, continue anyway
    }
  } catch {
    // lsof not available or port not in use, continue
  }
}

// ============================================================
// Kill existing servers (prevent KuzuDB lock conflicts)
// ============================================================

function killExistingServers(dbPath: string): void {
  try {
    const currentPid = process.pid;

    // Find knowledge-graph serve processes by command line
    const psResult = execSync(
      `ps aux | grep -E 'cli\\.js\\s+serve' | grep -v grep | awk '{print $2}' 2>/dev/null || true`,
      { encoding: 'utf-8', timeout: 3000 },
    ).trim();

    const allPids = new Set<number>();
    for (const raw of psResult.split('\n')) {
      const pid = parseInt(raw.trim(), 10);
      if (pid && pid !== currentPid) allPids.add(pid);
    }

    if (allPids.size === 0) return;

    for (const pid of allPids) {
      try {
        // Verify it's a node process running our CLI before killing
        const cmdline = execSync(`ps -p ${pid} -o comm=,args= 2>/dev/null`, {
          encoding: 'utf-8',
          timeout: 3000,
        }).trim();
        // Only kill node processes running cli.js serve
        if (cmdline.startsWith('node') && cmdline.includes('cli.js') && cmdline.includes('serve')) {
          log(`Killing existing server process ${pid} (${cmdline.split(/\s+/).slice(0, 4).join(' ')})`);
          process.kill(pid, 'SIGTERM');
        }
      } catch {
        // Process may have already exited
      }
    }

    // Brief wait for lock release
    execSync('sleep 0.5');
  } catch {
    // Non-fatal — if we can't kill, the DB open will fail with a clear error anyway
  }
}

// ============================================================
// Serve command
// ============================================================

async function runServe(parsed: ParsedArgs): Promise<void> {
  // Knowle-8w8nntq: Claude Code's `kg serve` is a relay that runs the server part below as a child it can restart after an
  // install; the relay variables mark the child. readRelayEnv also removes them, so the daemon and git children never see them.
  const { readRelayEnv, runRelay } = await import('./mcp-relay.js');
  const relay = readRelayEnv(process.env);
  if (relay.protocol === null) {
    await runRelay();
    return;
  }

  const project = discoverProject(cliStartDir());

  if (!project) {
    // Spec 7.2 item 3 (TR-8): registered at user scope, the server starts in every repository; with no project it
    // answers with zero tools and one line instead of exiting (Claude Code would show a bare "Connection closed").
    const { serveNoProject } = await import('./client.js');
    await serveNoProject(resolve(cliStartDir()));
    return;
  }

  // Project mode — daemon + client
  log(`Project: ${project.projectName} (${project.projectId.slice(0, 8)}...)`);
  updateLastAccessed(project.projectId);

  const config = resolveConfig(parsed);
  // Override DB path to project-local
  config.db.path = project.dbPath;

  // Kill and restart if port specified
  if (parsed.port) {
    killProcessOnPort(parsed.port);
  }

  let daemonUrl: string;
  try {
    daemonUrl = await ensureDaemon(project, config, parsed.port);
  } catch (e) {
    // A `kg compact` rebuild is running (item 56): the session stays up. Its first call fails with the compaction line
    // (rpcCall cannot reach the closed port, callWithRevive runs ensureDaemon again, which throws the line), and the call
    // after the compaction revives the daemon and registers the session as it does today.
    if (!(e instanceof CompactionRunningError)) throw e;
    console.error(e.message);
    daemonUrl = 'http://127.0.0.1:1';
  }

  const { clientMain } = await import('./client.js');
  await clientMain(daemonUrl, project, config, relay);
}

// ============================================================
// Init command
// ============================================================

function samePath(a: string, b: string): boolean {
  const real = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return real(a) === real(b);
}

/** TR4 review HIGH-1: .claude/ in $HOME is Claude Code's user-global folder; never install there without --force. */
function refuseHome(root: string, force: boolean): void {
  if (!force && samePath(root, homedir())) {
    console.error(`Error: refusing to install knowledge-graph artifacts in your home folder (${root}): .claude/ there is user-global. Run in a project folder, or pass --force`);
    process.exit(1);
  }
}

/** The project root for a command that installs files beside .knowledge-graph/; exits 1 naming `kg init` when there is none. */
function requireProject(): string {
  const project = discoverProject(cliStartDir());
  if (!project) {
    console.error(`Error: no knowledge-graph project found from ${process.cwd()} (looked up to the first .git): run kg init here first`);
    process.exit(1);
  }
  return project.projectDir;
}

/** The folder `kg setup-hooks` and `kg setup-skills` install into: the checkout the command runs in (a linked worktree's own folder, else the project folder). */
function requireWorkDir(): string {
  const project = discoverProject(cliStartDir());
  requireProject();
  return project!.workDir;
}

/** Install or refresh the shared artifacts (team-readiness 7.1) and print one line per target. Exits 1 on failure. */
function installAndPrint(root: string, only: ArtifactKind | undefined, overwrite: boolean, force = false): void {
  refuseHome(root, force);
  let result;
  try {
    result = installArtifacts(root, { only, overwrite });
  } catch (e) {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
  for (const l of result.lines) console.log(`  ${formatInstallLine(l)}`);
  if (result.changed) console.log(`\nCommit .claude/ and ${INSTALLED_REL} so teammates get the same hooks, skills and rule.`);
}

async function runInit(parsed: ParsedArgs): Promise<void> {
  const targetDir = resolve(process.cwd());
  // Team readiness R9: an older kg never touches a newer project (checked before anything else).
  const refusal = initFormatRefusal(targetDir);
  if (refusal) {
    console.error(`Error: ${refusal}`);
    process.exit(1);
  }
  const existing = discoverProject(targetDir);
  if (existing && existing.projectDir === targetDir) {
    // Spec 7.1: re-running kg init on an initialised project is the catch-up.
    console.log(`\nknowledge-graph project "${existing.projectName}" is already initialized here: refreshing its shared artifacts\n`);
    ensureGitignoreEntries(targetDir); // ignore lines added by later kg versions
  } else {
    if (!parsed.force && samePath(targetDir, homedir())) {
      console.error(`Error: refusing to create a knowledge-graph project in your home folder (${targetDir}): run kg init in a project folder, or pass --force`);
      process.exit(1);
    }
    try {
      const project = initProject(targetDir, undefined, parsed.force);
      console.log(`\nInitialized knowledge-graph for "${project.projectName}"\n`);
      console.log(`  Project ID: ${project.projectId}`);
      console.log(`  Config:     ${project.configPath}`);
      console.log(`  Database:   ${project.dbPath}\n`);
    } catch (e) {
      console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    }
  }
  // Gate D G1: an older kg's kg init would put its older rule, skills and hooks back over these. The daemon raises
  // kg_format at start too; raising it here, BEFORE the install (which may exit 1), closes the window before the first
  // daemon start (R9 then refuses). A failure only warns.
  try {
    if (raiseProjectFormat(join(targetDir, '.knowledge-graph', 'config.json'))) {
      console.log(`  raised kg_format to ${KG_FORMAT} in .knowledge-graph/config.json: older kg versions refuse to init or write here; commit it too`);
    }
  } catch (e) { console.error(`  warning: kg_format was not raised: ${e instanceof Error ? e.message : String(e)}`); }
  installAndPrint(targetDir, undefined, !!parsed.overwrite, parsed.force);
  // U5a [H1]: adopt only once kg-work is recorded (a kg init of the work-loop kg); before that nothing changes.
  if (flowRequired(targetDir)) {
    try {
      const r = setupSettings(targetDir);
      console.log(`  ${r.wroteSection ? 'wrote the pr section of .knowledge-graph/settings.json' : r.removedDisabled ? 'removed "enabled": false from the pr section' : 'pr section present'}`);
      for (const m of r.messages) console.log(`  ${m}`);
    } catch (e) { console.error(`  warning: the pr section was not written: ${e instanceof Error ? e.message : String(e)}`); }
  }
  const tracked = manifestTrackedLine(targetDir);
  if (tracked) console.log(`\n${tracked}`);
  console.log(`\nRun 'kg serve' or restart Claude Code to start using it.\n`);
}

// ============================================================
// Serve-standalone command (dashboard without MCP)
// ============================================================

async function runServeStandalone(parsed: ParsedArgs): Promise<void> {
  // Find project: from CWD or list all
  let project = discoverProject(cliStartDir());

  if (!project) {
    const projects = listProjects();
    if (projects.length === 0) {
      console.error('No projects found. Run "kg init" in a project directory first.');
      process.exit(1);
    }
    console.log('\nKnown projects:\n');
    projects.forEach((p, i) => {
      console.log(`  ${i + 1}. ${p.name} (${p.path})`);
    });
    console.log(`\nRun "kg serve-standalone" from inside a project directory.`);
    process.exit(0);
  }

  console.log(`\nProject: ${project.projectName}`);
  updateLastAccessed(project.projectId);

  const config = resolveConfig(parsed);
  config.db.path = project.dbPath;

  const daemonUrl = await ensureDaemon(project, config);
  console.log(`Dashboard: ${daemonUrl}`);
  console.log('Press Ctrl+C to stop.\n');

  // Keep alive
  await new Promise(() => {});
}

// ============================================================
// Daemon shutdown helper (used by stop + reset-db)
// ============================================================

/** What the stop did; `pid` is this project's daemon process that may still be ending (0 = none). */
interface StopOutcome { result: 'stopped' | 'none' | 'unknown'; pid: number }

/**
 * Ends this project's daemon and no other process (knowle-qmww4fj): the shutdown is posted only to an address whose /health
 * holds this project's id, and SIGTERM goes only to a number that `pidFileOwner` answers `ours` for.
 */
async function stopProjectDaemon(project: ProjectInfo): Promise<StopOutcome> {
  const portFile = project.daemonPortFile;
  const pidFile = project.daemonPidFile;

  if (!existsSync(portFile) && !existsSync(pidFile)) {
    return { result: 'none', pid: 0 };
  }

  let outcome: StopOutcome | null = null;

  // Try graceful shutdown via HTTP first
  if (existsSync(portFile)) {
    // asked before the stop: the daemon removes the number file before its end; another program's number is not waited for
    const owner = pidFileOwner(project);
    const pid = owner.whose === 'other' ? 0 : owner.pid;
    const port = readFileSync(portFile, 'utf-8').trim();
    const daemonUrl = `http://127.0.0.1:${port}`;
    try {
      const health = await (await fetch(`${daemonUrl}/health`, { signal: commandLimit(project, 3000) })).json() as { project_id?: string };
      if (health.project_id === project.projectId) {
        const res = await fetch(`${daemonUrl}/rpc/shutdown`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ force: true }),
          signal: commandLimit(project, 5000),
        });
        if (res.ok) {
          console.log(`  Daemon stopped (was on port ${port})`);
          await new Promise((r) => setTimeout(r, 300));
          outcome = { result: 'stopped', pid };
        }
      }
    } catch {
      // HTTP failed — fall through to PID kill
    }
  }

  // Fallback: signal by PID
  if (!outcome) {
    const { pid, whose } = pidFileOwner(project);
    if (whose === 'unknown') {
      console.error(`not stopped: the start time of process ${pid} could not be read, so it may be another program | fix: look at process ${pid}; if it is the kg daemon, end it with: kill ${pid}`);
      return { result: 'unknown', pid: 0 }; // the files stay
    }
    if (whose === 'other') console.log(`  process ${pid} is not this project's daemon: not stopped; the left-behind daemon.pid and daemon.port were removed`);
    if (whose === 'ours') {
      try {
        process.kill(pid, 'SIGTERM');
        console.log(`  Daemon stopped (killed PID ${pid})`);
        outcome = { result: 'stopped', pid };
      } catch {
        // Process already dead
      }
    }
  }

  // Clean up stale files
  const { unlinkSync: unlink } = await import('fs');
  try { if (existsSync(portFile)) unlink(portFile); } catch { /* ignore */ }
  try { if (existsSync(pidFile)) unlink(pidFile); } catch { /* ignore */ }

  return outcome ?? { result: 'none', pid: 0 };
}

// ============================================================
// Status command — show all projects and daemon health
// ============================================================

async function runStatus(): Promise<void> {
  const allProjects = listProjects();
  const currentProject = discoverProject(cliStartDir());

  // Deduplicate by path — keep the most recently accessed entry
  const byPath = new Map<string, typeof allProjects[number]>();
  for (const p of allProjects) {
    const existing = byPath.get(p.path);
    if (!existing || p.last_accessed > existing.last_accessed) {
      byPath.set(p.path, p);
    }
  }
  const projects = [...byPath.values()];

  console.log(`\nknowledge-graph status\n`);

  if (projects.length === 0) {
    console.log('  No registered projects. Run "kg init" in a project directory.\n');
    return;
  }

  const reset = '\x1b[0m';
  const green = '\x1b[32m';
  const red = '\x1b[31m';
  const yellow = '\x1b[33m';
  const dim = '\x1b[2m';
  const bold = '\x1b[1m';
  const cyan = '\x1b[36m';

  for (const entry of projects) {
    const isCurrent = currentProject?.projectId === entry.id;
    const marker = isCurrent ? ` ${cyan}<-- current${reset}` : '';
    console.log(`  ${bold}${entry.name}${reset}${marker}`);
    console.log(`  ${dim}${entry.path}${reset}`);
    console.log(`  ${dim}ID: ${entry.id.slice(0, 8)}...${reset}`);

    // Check daemon files
    const kgDir = join(entry.path, '.knowledge-graph');
    const portFile = join(kgDir, 'daemon.port');
    const pidFile = join(kgDir, 'daemon.pid');

    let port: number | null = null;
    let pid: number | null = null;

    if (existsSync(portFile)) {
      port = parseInt(readFileSync(portFile, 'utf-8').trim(), 10) || null;
    }
    if (existsSync(pidFile)) {
      pid = parseInt(readFileSync(pidFile, 'utf-8').trim(), 10) || null;
    }

    if (!port && !pid) {
      console.log(`  ${dim}Daemon: ${reset}${yellow}stopped${reset}`);
      console.log('');
      continue;
    }

    // Check if PID is actually alive
    let pidAlive = false;
    if (pid) {
      try {
        process.kill(pid, 0);
        pidAlive = true;
      } catch {
        pidAlive = false;
      }
    }

    if (!pidAlive && pid) {
      console.log(`  ${dim}Daemon: ${reset}${red}stale${reset} ${dim}(PID ${pid} not running, files remain)${reset}`);
      console.log('');
      continue;
    }

    // Health check via HTTP
    if (port) {
      const url = `http://127.0.0.1:${port}`;
      try {
        const res = await fetch(`${url}/health`, { signal: repairAwareTimeout(join(kgDir, 'data', 'knowledge'), 2000) });
        if (res.ok) {
          const health = await res.json() as {
            status: string;
            project_id: string;
            clients: number;
            uptime_ms: number;
          };

          const uptimeSec = Math.floor(health.uptime_ms / 1000);
          const uptimeMin = Math.floor(uptimeSec / 60);
          const uptimeHr = Math.floor(uptimeMin / 60);
          let uptimeStr: string;
          if (uptimeHr > 0) {
            uptimeStr = `${uptimeHr}h ${uptimeMin % 60}m`;
          } else if (uptimeMin > 0) {
            uptimeStr = `${uptimeMin}m ${uptimeSec % 60}s`;
          } else {
            uptimeStr = `${uptimeSec}s`;
          }

          console.log(`  ${dim}Daemon: ${reset}${green}running${reset}  ${dim}port=${port}  pid=${pid}  clients=${health.clients}  uptime=${uptimeStr}${reset}`);
          console.log(`  ${dim}Dashboard: ${reset}${url}`);
        } else {
          console.log(`  ${dim}Daemon: ${reset}${yellow}unhealthy${reset} ${dim}(HTTP ${res.status} on port ${port})${reset}`);
        }
      } catch {
        console.log(`  ${dim}Daemon: ${reset}${red}unreachable${reset} ${dim}(port ${port}, PID ${pid})${reset}`);
      }
    } else if (pidAlive) {
      console.log(`  ${dim}Daemon: ${reset}${yellow}running (no port file)${reset} ${dim}PID ${pid}${reset}`);
    }

    console.log('');
  }

  // Summary
  console.log(`  ${dim}${projects.length} project(s) registered${reset}\n`);
}

// ============================================================
// Logs command
// ============================================================

async function runLogs(): Promise<void> {
  const project = discoverProject(cliStartDir());
  if (!project) {
    console.error('No .knowledge-graph/ found. Run from a project directory.');
    process.exit(1);
  }

  const logFile = join(project.kgDir, 'logs', 'daemon.log');
  if (!existsSync(logFile)) {
    console.log('No log file found. Start the daemon first.');
    process.exit(0);
  }

  const content = readFileSync(logFile, 'utf-8');
  const lines = content.trim().split('\n').slice(-100);
  const dim = '\x1b[2m';
  const reset = '\x1b[0m';
  const colors: Record<string, string> = {
    error: '\x1b[31m',
    warn: '\x1b[33m',
    info: '\x1b[32m',
    debug: '\x1b[2m',
  };

  for (const line of lines) {
    try {
      const e = JSON.parse(line) as { ts: string; level: string; source: string; msg: string };
      const time = e.ts.split('T')[1]?.split('.')[0] ?? e.ts;
      console.log(`${dim}${time}${reset} ${colors[e.level] ?? ''}${e.level.padEnd(5)}${reset} ${dim}[${e.source}]${reset} ${e.msg}`);
    } catch {
      console.log(line);
    }
  }
}

// ============================================================
// Stop command
// ============================================================

async function runStop(): Promise<void> {
  const project = discoverProject(cliStartDir());

  if (!project) {
    console.error('No .knowledge-graph/ found in current directory or parents.');
    console.error('Run this command from inside a project with knowledge-graph initialized.');
    process.exit(1);
  }

  const { result } = await stopProjectDaemon(project);
  if (result === 'unknown') process.exit(1);
  if (result === 'none') {
    console.log('No daemon running for this project.');
    process.exit(0);
  }
}

// ============================================================
// Compact command (item 56): rebuild the database file under a mark no daemon start honours
// ============================================================

const COMPACT_STOP_WAIT_MS = 15_000; // the daemon's drain bound (10 s) plus 5 s
const readInt = (f: string): number => { try { return parseInt(readFileSync(f, 'utf-8').trim(), 10) || 0; } catch { return 0; } };
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Waits for the process to be gone; false when it is still there after the wait. */
async function ended(pid: number): Promise<boolean> {
  const deadline = Date.now() + COMPACT_STOP_WAIT_MS;
  while (alive(pid)) {
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
  return true;
}

/** Stops this project's daemon politely (no force: a registered session refuses). null = no daemon is left, else the line to print. */
async function stopDaemonForCompact(project: ProjectInfo): Promise<string | null> {
  const pid = readInt(project.daemonPidFile);   // read before the stop: the daemon removes the file before its end
  const port = readInt(project.daemonPortFile);
  if (port > 0) {
    const base = `http://127.0.0.1:${port}`;
    const up = await fetch(`${base}/health`, { signal: commandLimit(project, 3000) }).then((r) => r.ok).catch(() => false);
    if (up) {
      const res = await fetch(`${base}/rpc/shutdown`, { method: 'POST', signal: commandLimit(project, 5000) }).catch(() => null);
      if (res?.status === 409) {
        const body = await res.json().catch(() => ({})) as { clients?: number };
        return `not compacted: ${body.clients ?? 1} Claude Code session(s) use the daemon; close them, or run kg compact when none is open`;
      }
      if (!res?.ok) return 'not compacted: the daemon did not stop';
    }
  }
  if (pid > 0 && !(await ended(pid))) return 'not compacted: the daemon did not stop';
  return null;
}

/** The exit code of `kg compact`; the mark is removed on every path. */
async function compactProject(project: ProjectInfo, parsed: ParsedArgs): Promise<number> {
  const config = resolveConfig(parsed);
  if (config.storage.backend !== 'kuzu') { console.error('kg compact supports the kuzu backend only'); return 1; }
  try { checkRepairMark(project.dbPath); writeCompactMark(project.kgDir); }
  catch (e) { if (e instanceof CompactionRunningError || e instanceof RepairRunningError) { console.error(e.message); return 1; } throw e; }
  try {
    if (!existsSync(project.dbPath)) { console.log('nothing to compact: no database file'); return 0; }
    const stopLine = await stopDaemonForCompact(project);
    if (stopLine) { console.error(stopLine); return 1; }
    removeCompactLeftovers(project.dbPath);
    const result = await finishPending(await compactDatabase(project.dbPath), project.dbPath);
    if (!result.ok) { console.error(result.reason); return 1; }
    const mb = (n: number): string => (n / 1048576).toFixed(1);
    const after = result.afterFailure ? `; the new file is in use (a step after the swap mark failed: ${result.afterFailure})` : '';
    console.log(`${mb(result.oldBytes)} MB -> ${mb(result.newBytes)} MB, backup ${basename(result.backup)} (${result.tables === undefined ? '' : `${result.tables} tables, `}every row count equal)${after}`);
    return 0;
  } catch (e) {
    // a repair that began after the first question
    if (e instanceof RepairRunningError) { console.error(e.message); return 1; }
    throw e;
  } finally {
    removeCompactMark(project.kgDir);
  }
}

async function runCompact(parsed: ParsedArgs): Promise<void> {
  const project = discoverProject(cliStartDir());
  if (!project) {
    console.error('No .knowledge-graph/ found in current directory or parents.');
    process.exit(1);
  }
  process.exit(await compactProject(project, parsed));
}

// ============================================================
// Setup/Remove hooks commands
// ============================================================

/**
 * Folder where project discovery starts. In a hook process Claude Code sets CLAUDE_PROJECT_DIR
 * (the session's start folder, which a Bash `cd` does not move), so `kg prime`, `kg context` and
 * `kg goal` hooks read the same KG as the MCP server and the shell hooks (kg-lib.sh). Elsewhere
 * (a terminal, an agent's Bash call) it is the current folder.
 */
function cliStartDir(): string {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}


/** Root for files that live beside .knowledge-graph/ (hooks, settings, skills); without a project, the current folder, said once. */
function projectRootOrCwd(): string {
  const project = discoverProject(cliStartDir());
  if (project) return project.projectDir;
  console.log(`No knowledge-graph project found from ${process.cwd()} (looked up to the first .git); using this folder.`);
  return process.cwd();
}

async function runSetupHooks(parsed: ParsedArgs): Promise<void> {
  try {
    execSync('command -v jq', { stdio: 'ignore' });
  } catch {
    console.error('Error: jq is required for hook setup. Install: brew install jq');
    process.exit(1);
  }
  const root = requireWorkDir();
  if (parsed.local) {
    refuseHome(root, parsed.force);
    // R9 before anything is written (the script writes first), then raise kg_format as `kg init` does.
    const cfgPath = join(root, '.knowledge-graph', 'config.json');
    const refusal = formatRefusal(readProjectFormat(cfgPath));
    if (refusal) { console.error(refusal); process.exit(1); }
    try {
      if (raiseProjectFormat(cfgPath)) console.log(`  raised kg_format to ${KG_FORMAT} in .knowledge-graph/config.json: older kg versions refuse to init or write here; commit it too`);
    } catch (e) { console.error(`  warning: kg_format was not raised: ${e instanceof Error ? e.message : String(e)}`); }
    // Spec 7.1 --local: today's behaviour for a project that is not shared (bare kg commands in the local file).
    const scriptPath = join(artifactsDir(), 'scripts', 'setup-hooks.sh');
    console.log('Installing KG hooks into .claude/settings.local.json (--local)...\n');
    try {
      execSync(`bash "${scriptPath}"`, { cwd: root, stdio: 'inherit' });
    } catch {
      console.error('Hook setup failed.');
      process.exit(1);
    }
    // The script does not delete retired hook files; a --local project keeps none of them either.
    try {
      for (const l of retireHooksInProject(root, !!parsed.overwrite)) console.log(formatInstallLine(l));
    } catch (e) {
      console.error(`Retiring old hooks failed: ${(e as Error).message}`);
      process.exit(1);
    }
  } else {
    console.log('Installing KG hooks into .claude/hooks/ and the shared .claude/settings.json...\n');
    installAndPrint(root, 'hooks', !!parsed.overwrite, parsed.force);
  }
  console.log('\nRestart Claude Code to activate the hooks.');
}

async function runRemoveHooks(): Promise<void> {
  try {
    execSync('command -v jq', { stdio: 'ignore' });
  } catch {
    console.error('Error: jq is required for hook removal. Install: brew install jq');
    process.exit(1);
  }
  const scriptPath = join(artifactsDir(), 'scripts', 'remove-hooks.sh');
  console.log('Removing KG enforcement hooks...\n');
  try {
    execSync(`bash "${scriptPath}"`, { cwd: projectRootOrCwd(), stdio: 'inherit' });
  } catch {
    console.error('Hook removal failed.');
    process.exit(1);
  }
  const root = projectRootOrCwd();
  if (existsSync(join(root, INSTALLED_REL))) {
    try {
      if (forgetHookTargets(root)) console.log(`  Dropped the hook and registration keys from ${INSTALLED_REL}`);
      else console.log(`  could not update ${INSTALLED_REL}`);
    } catch (e) {
      console.error(`Error: could not update ${INSTALLED_REL}: ${(e as Error).message}`);
      process.exit(1);
    }
  }
  console.log('\nHooks removed. Restart Claude Code to apply changes.');
}

// ============================================================
// Prime command — output skill context for hook injection
// ============================================================

function buildPrimeContent(): string {
  const skillsDir = getSkillsSourceDir();
  const sections: string[] = [];

  // --- Guide skill (full content) ---
  const guidePath = join(skillsDir, 'knowledge-graph-guide', 'SKILL.md');
  if (existsSync(guidePath)) {
    const raw = readFileSync(guidePath, 'utf-8');
    // Strip frontmatter
    const stripped = raw.replace(/^---[\s\S]*?---\s*/, '');
    sections.push(stripped.trim());
  }

  // --- Condensed kg-storing ---
  const storingPath = join(skillsDir, 'kg-storing', 'SKILL.md');
  if (existsSync(storingPath)) {
    sections.push(`## Storing Rules (from kg-storing)

- Categories: fact (verified statement), rule (constraint+rationale), insight (inferred, needs confirmation), question (open question), workflow (multi-step process)
- Source rules (hook-enforced): insight/question MUST have source (observed:*, code-review:*, user-confirmed:*, discussion-with-user:*). fact/rule/workflow CANNOT use observed:* or code-review:*
- Interview protocol: If inferring from code → store as insight with source:observed:* → ask user to confirm → evolve to fact/rule
- Content: natural language only, no code snippets. Keywords 1-15, domain max 50 chars, summary max 200 chars
- Always call knowledge_list first and reuse existing domains`);
  }

  // --- Condensed kg-exploring ---
  const exploringPath = join(skillsDir, 'kg-exploring', 'SKILL.md');
  if (existsSync(exploringPath)) {
    sections.push(`## Exploring Rules (from kg-exploring)

- Query before store: knowledge_list for domain overview, knowledge_query for semantic deep search
- Trust order: canonical > promoted > validated > active > hypothesis > refuted
- Confidence >= 0.8 is trustworthy. Refuted chunks excluded from query by default
- Domain reuse: check existing domains, never create synonyms (e.g., use "dependency-injection" not "di" if former exists)`);
  }

  // --- Condensed kg-lifecycle ---
  const lifecyclePath = join(skillsDir, 'kg-lifecycle', 'SKILL.md');
  if (existsSync(lifecyclePath)) {
    sections.push(`## Lifecycle Rules (from kg-lifecycle)

- State machine: hypothesis →[3x confirm + conf>=0.85]→ validated →[golden evidence]→ promoted →[conf>=0.9]→ canonical
- Direct path: active →[promote]→ promoted (for fact/rule/workflow)
- Validate: always include evidence (hook blocks without it). Prefixes: user:, docs:, code:, tests:, task:
- Promote: requires ALL 4 golden evidence sources in reason: [docs:path] [code:path:line] [tests:path] [task:issue-id]
- Refute needs evidence_kind: reality or owner → refuted in one call; reasoning → the note stays, marked in doubt (ask the owner)
- Confirm with evidence_kind reality or owner revives a refuted chunk to hypothesis`);
  }

  // --- Pointer to sub-skills ---
  sections.push(`## Detailed Workflows

For complete workflows, load the skill by name (.claude/skills/<name>/SKILL.md):
- kg-storing — full storing workflow, category decision table, source rules
- kg-exploring — search workflow, trust assessment, filter tips
- kg-lifecycle — validation, promotion, golden evidence details
- kg-life-knowledge — operational learnings (coding gotchas, patterns)
- kg-session-state — working memory across sessions (resume, context, plans, tasks, decisions)
- kg-beads — issues/bugs as first-class graph nodes (create, ready-work, closed loop, replaces beads)
- kg-troubleshooting — error diagnosis, common failures`);

  return sections.join('\n\n');
}

// Default prime injects only this short block instead of the full guide (~12K chars
// per session start). The guide is installed as a project skill, so Claude opens it
// on demand. `kg prime --full` / KG_PRIME_FULL=1 restores the full guide.

/**
 * Fetch a mini-briefing from the running daemon.
 * Returns formatted text or empty string if daemon unavailable.
 * Non-blocking: 2s timeout on health, 3s on RPC.
 */
// ------------------------------------------------------------
// Strict session identity. Every daemon tool RPC must carry `client_session_id`;
// a missing session id is an ERROR (stderr + exit 1), never a silent fallback.
// exit 1 is a non-blocking hook error (only exit 2 blocks), so it is visible but
// does not stop the tool/prompt.
// ------------------------------------------------------------

/** Hook entry points: the session id comes from the hook stdin payload. */
function requireHookSession(sessionId: string, what: string): string {
  if (!sessionId) {
    console.error(`kg ${what}: hook payload has no session_id — every KG call must carry a session id`);
    process.exit(1);
  }
  return sessionId;
}

/** `--session <id>` given on the command line (global flag), if any. */
const cliExplicitSession: string | undefined = (() => {
  const i = rawArgs.indexOf('--session');
  return i >= 0 ? rawArgs[i + 1] : undefined;
})();

/** Manual CLI commands: --session <id> else CLAUDE_CODE_SESSION_ID, else error exit 1. */
function requireCliSession(explicit?: string): string {
  const id = cliSessionId(explicit);
  if (!id) {
    console.error('Error: no session id — pass --session <id> or run inside Claude Code (CLAUDE_CODE_SESSION_ID is not set); find an id with `kg session list`');
    process.exit(1);
  }
  return id;
}

/** The line a daemon answered with while its long startup import runs (src/import-progress.ts); `kg prime` shows it as its Knowledge item. */
let primeImporting: string | null = null;
function noteImporting(body: { error?: unknown }): void {
  const m = (body.error as { message?: unknown } | undefined)?.message;
  if (typeof m === 'string' && isImportingMessage(m)) primeImporting = m;
}

async function fetchDaemonBriefing(project: ProjectInfo, sessionId: string): Promise<BriefingData | null> {
  try {
    if (!existsSync(project.daemonPortFile)) return null;

    const port = parseInt(readFileSync(project.daemonPortFile, 'utf-8').trim(), 10);
    if (!(port > 0)) return null;

    const url = `http://127.0.0.1:${port}`;

    // Health check (2s timeout)
    const healthRes = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
    const health = await healthRes.json() as { status: string; project_id: string };
    if (health.status !== 'ok' || health.project_id !== project.projectId) return null;

    // Fetch briefing via JSON-RPC (3s timeout)
    const rpcRes = await fetch(`${url}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'knowledge_briefing',
        params: { top_domains: 10, recent_days: 7, client_session_id: sessionId },
        id: 1,
      }),
      signal: AbortSignal.timeout(3000),
    });
    const rpcBody = await rpcRes.json() as { result?: BriefingData; error?: unknown };
    noteImporting(rpcBody);
    if (!rpcBody.result) return null;

    return rpcBody.result;
  } catch {
    // Daemon not running, timeout, or any error — skip silently
    return null;
  }
}

/**
 * Fetch the project-scoped resume packet from the running daemon.
 * Returns a compact markdown block or empty string if daemon unavailable / empty.
 * Non-blocking: 2s timeout on health, 3s on RPC. Silent on any failure.
 * Project-scoped (no session_id) so it works on a brand-new session.
 */
async function fetchDaemonResume(project: ProjectInfo, sessionId: string): Promise<ResumeData | null> {
  try {
    if (!existsSync(project.daemonPortFile)) return null;

    const port = parseInt(readFileSync(project.daemonPortFile, 'utf-8').trim(), 10);
    if (!(port > 0)) return null;

    const url = `http://127.0.0.1:${port}`;

    // Health check (2s timeout)
    const healthRes = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
    const health = await healthRes.json() as { status: string; project_id: string };
    if (health.status !== 'ok' || health.project_id !== project.projectId) return null;

    // Fetch resume via JSON-RPC (3s timeout). Project-scoped — no session_id.
    const rpcRes = await fetch(`${url}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'state_resume',
        params: { project_id: project.projectId, client_session_id: sessionId },
        id: 1,
      }),
      signal: AbortSignal.timeout(3000),
    });
    const rpcBody = await rpcRes.json() as { result?: ResumeData; error?: unknown };
    noteImporting(rpcBody);
    if (!rpcBody.result) return null;

    return rpcBody.result;
  } catch {
    // Daemon not running, timeout, or any error — skip silently
    return null;
  }
}

/**
 * Fetch the count of orphan chunks (decisions/insights not linked to any issue)
 * so the resume/startup briefing can nudge the AI to anchor + re-link them. Reuses
 * the existing issue_orphans handler. Returns '' silently on any error.
 */
async function fetchDaemonOrphanCount(project: ProjectInfo, sessionId: string): Promise<number> {
  try {
    if (!existsSync(project.daemonPortFile)) return 0;
    const port = parseInt(readFileSync(project.daemonPortFile, 'utf-8').trim(), 10);
    if (!(port > 0)) return 0;
    const url = `http://127.0.0.1:${port}`;
    const rpcRes = await fetch(`${url}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'issue_orphans',
        params: { limit: 50, client_session_id: sessionId },
        id: 1,
      }),
      signal: AbortSignal.timeout(3000),
    });
    const body = await rpcRes.json() as { result?: Array<{ id: string }>; error?: unknown };
    noteImporting(body);
    const n = body.result?.length ?? 0;
    return n;
  } catch {
    return 0;
  }
}

/**
 * The bead this session is anchored to (`current_issue`), read from the running daemon,
 * for the `Refs:` prime line (links spec 7.4). Rows are keyed by the ROOT session.
 * Returns null silently on any error, like the other prime fetchers.
 */
async function fetchDaemonCurrentIssue(project: ProjectInfo, sessionId: string): Promise<string | null> {
  try {
    if (!existsSync(project.daemonPortFile)) return null;
    const port = parseInt(readFileSync(project.daemonPortFile, 'utf-8').trim(), 10);
    if (!(port > 0)) return null;
    const marker = async (key: string): Promise<string | null | undefined> => {
      const rpcRes = await fetch(`http://127.0.0.1:${port}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: 'state_get_context',
          params: { session_id: key, limit: 200, client_session_id: sessionId },
          id: 1,
        }),
        signal: AbortSignal.timeout(3000),
      });
      const body = await rpcRes.json() as { result?: StateGetContextResult };
      return body.result ? currentIssueMarker(body.result.trail) : undefined;
    };
    // F3 (C2): the session's own actor first (a teammate is its own actor, the lead and its /clear
    // chain share the root); only without any marker of its own, the root's.
    const root = rootOf(sessionId);
    const base = actorBaseOf(sessionId);
    const own = await marker(base);
    if (own !== undefined) return own;
    return base !== root ? ((await marker(root)) ?? null) : null;
  } catch {
    return null;
  }
}

/** Subset of StateResumeResult used for prime output formatting */
interface ResumeData {
  active_context: Array<{
    focus: string;
    next_step: string | null;
    refs: string[];
  }>;
  open_tasks: Array<{
    title: string;
    status: string;
    blocked_by: string[];
  }>;
  active_plans: Array<{
    title: string;
    version: number;
    clone_path: string | null;
  }>;
  recent_decisions: Array<{
    summary: string;
    domain: string;
    doubt?: string;
  }>;
}

/** Subset of BriefingResult used for prime output formatting */
interface BriefingData {
  domains: Array<{
    name: string;
    chunk_count: number;
    top_lifecycle: string;
    avg_confidence: number;
    open_questions: number;
  }>;
  stats: {
    total_chunks: number;
    total_edges: number;
    by_lifecycle: Record<string, number>;
  };
  open_questions: Array<{
    id: string;
    summary: string;
    domain: string;
  }>;
  stale_knowledge: Array<{
    id: string;
    summary: string;
    domain: string;
  }>;
}

/** Resume caps (BR-8): 5 tasks, 3 plan titles, 3 decisions cut to 120 characters. */
function resumeItems(data: ResumeData | null): HookItem[] {
  if (!data) return [];
  const items: HookItem[] = [];
  const latest = data.active_context[0];
  if (latest) {
    items.push(['Focus', latest.focus]);
    if (latest.next_step) items.push(['Next', latest.next_step]);
  }
  const tasks = data.open_tasks;
  if (tasks.length > 0) {
    const blocked = tasks.filter((t) => t.status === 'blocked').length;
    const lines = tasks.slice(0, 5).map((t) => `[${t.status}] ${t.title}${t.blocked_by.length > 0 ? ` [blocked_by: ${t.blocked_by.join(', ')}]` : ''}`);
    if (tasks.length > 5) lines.push(`... and ${tasks.length - 5} more (state_task_list)`);
    items.push(['Tasks', [`${tasks.length} open${blocked > 0 ? ` (${blocked} blocked)` : ''}`, ...lines].join('\n')]);
  }
  for (const p of data.active_plans.slice(0, 3)) items.push(['Plans', p.title]);
  for (const d of data.recent_decisions.slice(0, 3)) items.push(['Decisions', cutChars(oneLine(`[${d.domain}] ${d.summary}`), 120) + doubtSuffix(d.doubt)]);
  return items;
}

/** One Knowledge line: chunk count, each domain's count, the unlinked captures with the call that lists them. */
function knowledgeItem(data: BriefingData | null, orphans: number): HookItem[] {
  if (!data || data.stats.total_chunks === 0) return [];
  const doms = data.domains.map((d) => `${d.name} ${d.chunk_count}`).join(', ');
  const parts = [`${data.stats.total_chunks} chunks`, ...(doms ? [`active by domain: ${doms}`] : []), ...(orphans > 0 ? [`${orphans} not linked to a bead (issue_orphans)`] : [])];
  return [['Knowledge', parts.join('; ')]];
}

/** The last ending of a goal, as the text under `Check:`. */
function endedText(e: { end_reason: string; rules?: string }): string {
  const m = /^bead (\S+) closed$/.exec(e.end_reason);
  return goalEndedLine(m ? `${m[1]} closed` : e.end_reason, e.rules);
}

/** The records of what an agent was already shown before an edit or after a shell command: gone after a compaction. */
const SHOWN_MARKS = ['pushed', 'shell-pushed', 'modules-seen'];

/**
 * The session's hook marks, `kg-<name>-<session_id>[-<agent_id>]`, at a session start. startup and resume: all of them,
 * so a resumed session never inherits stale marks. compact: the "already shown" records. clear: the topics mark.
 */
function clearSessionMarks(source: string, sid: string): void {
  const dir = markerDir();
  if (!existsSync(dir)) return;
  const own = (name: string): string => `kg-${name}-${sid}`;
  let gone: (file: string) => boolean;
  if (source === 'startup' || source === 'resume') {
    const lead = new Set([...SHOWN_MARKS, 'domains-checked', 'session-reminder'].map(own));
    gone = (f) => lead.has(f) || (f.startsWith('kg-') && f.includes(`-${sid}-`)); // and every subagent's marks
  } else if (source === 'compact') {
    gone = (f) => SHOWN_MARKS.some((n) => f === own(n) || f.startsWith(`${own(n)}-`));
  } else if (source === 'clear') {
    gone = (f) => f === own('domains-checked');
  } else return;
  for (const f of readdirSync(dir).filter(gone)) rmSync(join(dir, f), { force: true });
}

async function runPrime(): Promise<void> {
  // Read stdin for hook input JSON
  let source = 'startup';
  let sessionId = '';
  let transcriptPath = '';
  let hookCwd = '';

  try {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(chunk);
    }
    const input = Buffer.concat(chunks).toString('utf-8').trim();
    if (input) {
      const parsed = JSON.parse(input);
      source = parsed.source || 'startup';
      sessionId = parsed.session_id || '';
      transcriptPath = parsed.transcript_path || '';
      hookCwd = typeof parsed.cwd === 'string' ? parsed.cwd : '';
    }
  } catch {
    // No stdin or invalid JSON — falls through to the missing-session error below
  }
  requireHookSession(sessionId, 'prime');
  // first, so it also happens when the rest of prime fails or no daemon answers
  clearSessionMarks(source, sessionId);

  // Discover project early — needed for briefing + activity log
  const project = discoverProject(cliStartDir());
  // Epic knowle-rh8cloq: the packet block and the bead's files come from the folder the session works in (a worktree), not the start folder
  const workProject = project && hookCwd ? editFolder(project, { cwd: hookCwd }).project : project;
  const workDir = workProject?.workDir;

  // Session dictionary: register this session (fill-empty-only) and chain /clear
  // to the previous session of the SAME Claude Code process. The hook only
  // sees the NEW id, so a per-process pointer file remembers the last one (see
  // procKey). Fail-open: never block session start.
  if (sessionId) {
    try {
      // R-1: only a real start moves the per-process pointer. A real start's hook input names the
      // transcript `<session_id>.jsonl`; a hand-run or test `kg prime` has no such path, and a known
      // teammate (its record has parent_id) already holds its own pointer. Otherwise a stray run would
      // steal the pointer and the lead's next /clear would chain to the stray id and lose its goal.
      const realStart = !!transcriptPath && basename(transcriptPath) === `${sessionId}.jsonl` && !readSession(sessionId)?.parent_id;
      fillSession(sessionId, { started_at: new Date().toISOString(), status: 'active', project_dir: project?.projectDir ?? cliStartDir() });
      const prev = realStart ? swapProcPointer(procKey(), sessionId) : '';
      // Chain ONLY on /clear (new id, same process). /resume REUSES the original id of
      // an old session, so chaining it would make the throwaway session its root.
      if (prev && source === 'clear') {
        fillSession(prev, {}); // make sure the chain target exists (no dangling link)
        // WT-1: a teammate's (parent_id) /clear successor stays a teammate: parent_id, not
        // continues_id, or it would count as a root and could change the lead's goal.
        if (readSession(prev)?.parent_id) fillSession(sessionId, { parent_id: rootOf(prev) });
        else fillSession(sessionId, { continues_id: rootOf(prev) }); // the ROOT, so chains stay one hop deep
      }
    } catch (e) {
      log('session-dictionary: prime registration failed (non-fatal):', e);
    }
  }

  // Fetch the live resume packet, briefing and orphan count from the daemon (non-blocking, fast); they are data here,
  // the items below are built from them. Links L1 (spec 7.4): the anchor bead, for the `Refs: <bead>` habit, comes in the
  // same Promise.all, so a hung daemon costs one timeout, not two.
  let anchorRef: string | null = null;
  const wantsBriefing = !!project && (source === 'startup' || source === 'compact' || source === 'resume');
  const [resumeData, briefingData, orphanCount, anchor] = await Promise.all([
    wantsBriefing ? fetchDaemonResume(project!, sessionId) : Promise.resolve(null),
    wantsBriefing ? fetchDaemonBriefing(project!, sessionId) : Promise.resolve(null),
    wantsBriefing ? fetchDaemonOrphanCount(project!, sessionId) : Promise.resolve(0),
    project && sessionId ? fetchDaemonCurrentIssue(project, sessionId) : Promise.resolve(null),
  ]);
  anchorRef = anchor;
  // Per-session GOAL (anti-drift north star), keyed by the ROOT session. /clear chains the new id to the old one
  // (continues_id), so the goal survives /clear and is re-injected here; it ends only by goal_clear / `kg goal clear`,
  // its bead's close, or a new goal_set. End a goal whose bead is closed or gone in the sync folder (no daemon), say the
  // last ending once, offer the goal_set when anchored without a goal, the mismatch line when the anchor names another bead.
  const sessionRoot = sessionId ? rootOf(sessionId) : '';
  // BR-4: a teammate's own Epic goal first, then its root's
  const root = project && sessionId ? goalKeyFor(project.kgDir, sessionId, sessionRoot) : sessionRoot;
  let goalRecord: GoalRecord | null = project && sessionId ? freshGoal(project, root) : null;
  const beadRefs = [goalRecord?.issue_ref, anchorRef, anchorRef ? beadFamily(anchorRef) : ''].filter((r): r is string => !!r);
  const beads = project && beadRefs.length > 0 ? readBeadsFromSync(project.kgDir, beadRefs) : null;
  if (project && goalRecord?.issue_ref) {
    writeBeadCheck(project.kgDir, root, Date.now());
    if (endGoalIfBeadGone(project.kgDir, root, goalRecord, beads)) goalRecord = null;
  }
  const lastEnded = project && sessionId ? (takeLastEnding(project.kgDir, sessionId) ?? (root !== sessionId ? takeLastEnding(project.kgDir, root) : null)) : null;
  // beads === null: the sync folder could not be read, status unknown -> keep the old behaviour.
  const anchorBead = anchorRef && beads ? beads.get(anchorRef) : undefined;
  const anchorOpen = !!anchorRef && (beads === null || (!!anchorBead && anchorBead.status !== 'closed'));
  const lead = !isNonRootCaller(sessionId);
  const items: HookItem[] = [];
  const checks: string[] = []; // BR-7 order: no-goal offer, mismatch, stale, goal ended
  if (goalRecord) {
    items.push(...goalItems(goalRecord, Date.now(), { owner: goalOwnerFor(sessionId, root) }));
    if (lead && anchorOpen && goalRecord.issue_ref && beadFamily(goalRecord.issue_ref) !== beadFamily(anchorRef!)) {
      checks.push(goalMismatchLine(goalRecord.issue_ref, anchorRef!, 'prime'));
    }
    if (lead && project) {
      const stale = staleLine(goalRecord, namedBeads(goalRecord, project.kgDir), Date.now());
      if (stale) checks.push(stale);
    }
    // Ledger: hash the goal WITHOUT the age, exactly what `kg context` hashes, so the first prompt after prime does not repeat the goal.
    if (project) writeInjection(project.kgDir, sessionId, goalHash(goalPlain(goalRecord)), lastContextTokens(transcriptPath), root);
  } else if (lead && sessionId && source !== 'clear') {
    checks.unshift(anchorOpen ? noGoalOffer(beadFamily(anchorRef!), beads?.get(beadFamily(anchorRef!))?.title) : noGoalOffer());
  }
  if (lastEnded) checks.push(endedText(lastEnded));
  for (const c of checks) items.push(['Check', c]);
  if (source !== 'clear') {
    // A long startup import: the daemon answered with its line, which is the whole KG item (no daemon-fed items).
    if (primeImporting) items.push(['Knowledge', primeImporting]);
    else items.push(...resumeItems(resumeData), ...knowledgeItem(briefingData, orphanCount));
  }
  // module awareness: the modules of the bead the session works on (the anchor, else the goal's bead)
  const moduleRef = anchorOpen ? beadFamily(anchorRef!) : (goalRecord?.issue_ref ?? '');
  const moduleBead = moduleRef && beads ? beads.get(moduleRef) : undefined;
  let moduleText = '';
  if (project && moduleBead && moduleBead.status !== 'closed') moduleText = primeModulesLine(workProject ?? project, moduleRef, moduleBead.tags);
  const fileItems: string[] = [];
  if (source === 'resume' && anchorOpen) fileItems.push(`anchored on ${anchorRef}`);
  let refsText = anchorOpen ? refsPrimeLine(anchorRef!) : '';
  // U2: the step the anchor names (a local read of the packet's TODO.md; no daemon, no git).
  let stepText = '';
  if (project && anchorOpen && parseStepRef(anchorRef!)) {
    const v = stepViewOfRef(project.kgDir, project.projectDir, anchorRef!);
    if (v) stepText = stepLine(anchorRef!, v);
  }
  let primeBeadRef: string | null = anchorOpen ? anchorRef! : null;
  // PR packet block (PR spec 4.3a): no daemon; silent unless the project adopted the flow; never breaks prime.
  let packetLines: string[] = [];
  let approvalsText = '';
  if (project) {
    try {
      const pr = await primeBlock(workDir ?? project.workDir, { project: workProject ?? project, skipNextStep: !!stepText });
      packetLines = pr.lines.filter((l) => !l.startsWith('## ')).map((l) => l.trimStart());
      if (!refsText && pr.beadRef) { refsText = refsPrimeLine(pr.beadRef); primeBeadRef = pr.beadRef; }
      const approvals = approvalsLine(project.kgDir, pr.packetId ?? '', pr.beadRef ?? ''); // board-approvals: a local read of state/approvals; no packet: the project's pending records
      if (approvals) approvalsText = approvals;
    } catch { /* best effort */ }
  }
  // Links L2 + W2 (links 7.4, workflow-tools 6.2): the bead's files from its Refs: commits (local git under
  // links.git_timeout_ms) and where the full list is. Best effort: never breaks prime.
  if (project && primeBeadRef) {
    try {
      const ls = linksSettings(projectSettingsRoots(project));
      const f = beadFiles(workDir ?? project.workDir, primeBeadRef, ls, process.env.KG_PUSH_NO_DEADLINE === '1' ? undefined : ls.git_timeout_ms); // test-only switch: no deadline (consult-push.ts)
      const why = f.files.length ? undefined : f.missing.find(m => !m.includes('(shallow)'));
      // Links L3 (links 7.4): the related beads of the last lookup, read from the cache only (no git, no model).
      fileItems.push(...[filesPrimeLine(primeBeadRef, f.files.map(x => x.path), why), primeRelatedBlock(project.kgDir, primeBeadRef), refsText, fullListPrimeLine(primeBeadRef)].filter(Boolean));
    } catch { /* best effort */ }
  } else if (refsText) fileItems.push(refsText);
  // Epic knowle-n53hs7h: one line when decisions promise work nobody is doing (sync folder only, no daemon).
  if (project && (source === 'startup' || source === 'clear' || source === 'resume' || source === 'compact')) {
    try {
      const n = openPromises(project.kgDir).length;
      if (n > 0) items.push(['Promises', `${n} open (kg promises)`]);
    } catch { /* best effort */ }
  }
  if (packetLines.length) items.push(['Packet', packetLines.join('\n')]);
  const packetsWarning = project ? packetsIgnoreWarning(project.projectDir) : null; // knowle-xnzgw4r: every prime source
  if (packetsWarning) items.push(['Packet', packetsWarning]);
  if (approvalsText) items.push(['Approvals', approvalsText]);
  if (stepText) items.push(['Step', stepText]);
  for (const f of fileItems) items.push(['Files', f]);
  if (moduleText) items.push(['Module', moduleText]);
  const noMap = project ? noMapItem(workProject ?? project) : '';
  if (noMap) items.push(['Module', noMap]);
  if (sessionId) items.push(['Session', sessionId]);
  // `kg prime --full`, typed by a person, still prints the whole guide; the hook never does (an environment value could put it in every session start).
  const guide = rawArgs.includes('--full') ? buildPrimeContent() : '';
  const additionalContext = [hookBlock('start', items), guide].filter(Boolean).join('\n\n');

  // Log session event to activity.log
  try {
    if (project) {
      appendActivity(join(project.kgDir, 'activity.log'), {
        ts: new Date().toISOString(),
        session: sessionId || 'unknown',
        event: 'session_start',
        source,
        briefing_injected: briefingData !== null,
      });
    }
  } catch { /* non-fatal */ }

  // Output hook-compatible JSON to stdout
  const output = {
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext,
    },
  };

  console.log(JSON.stringify(output));
}

// ============================================================
// Context command (UserPromptSubmit auto-query hook)
// ============================================================

function shouldSkipPrompt(prompt: string): boolean {
  const trimmed = prompt.trim();
  if (trimmed.length < 15) return true;
  if (trimmed.startsWith('/')) return true;
  const trivial = new Set([
    'yes', 'no', 'ok', 'sure', 'thanks', 'done', 'continue',
    'y', 'n', 'lgtm', 'looks good', 'go ahead', 'proceed',
    'correct', 'right', 'nope', 'yep', 'yeah', 'please',
    'thank you', 'thx', 'ty', 'ok thanks',
  ]);
  return trivial.has(trimmed.toLowerCase());
}

interface ContextChunkResult {
  doubt?: string;
  id: string;
  metadata: { summary: string };
  score: number;
  similarity?: number;
}

/** Hits floor (BR-11): search score at least 0.5 and meaning similarity at least `meaning_floor` (0.55). */
const HIT_MIN_SCORE = 0.5;
const MAX_PROMPT_HITS = 2;

/** At most two hits, each `<8-char id> <summary cut to 100 characters>` on one line. */
function promptHits(chunks: ContextChunkResult[], meaningFloor: number): string[] {
  return chunks
    .filter((c) => c.score >= HIT_MIN_SCORE && typeof c.similarity === 'number' && c.similarity >= meaningFloor)
    .slice(0, MAX_PROMPT_HITS)
    .map((c) => `${c.id.slice(0, 8)} ${cutChars(oneLine(c.metadata?.summary ?? ''), 100)}${doubtSuffix(c.doubt)}`);
}

/** The sync notice of this prompt, kept outside runContext: a failure in the rest of it still answers with the notice. */
let promptNotice = '';
const promptAnswer = (text: string): string => JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } });

async function runContext(): Promise<void> {
  // 1. Read stdin for hook input JSON (prompt + session_id)
  let promptText = '';
  let sessionId = '';
  let transcriptPath = '';
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(chunk);
    }
    const input = Buffer.concat(chunks).toString('utf-8').trim();
    if (input) {
      const parsed = JSON.parse(input);
      promptText = parsed.prompt || '';
      sessionId = parsed.session_id || '';
      transcriptPath = parsed.transcript_path || '';
    }
  } catch {
    // No stdin or invalid JSON — falls through to the missing-session error below
  }
  requireHookSession(sessionId, 'context');
  // The person's own words (Epic knowle-0579qjm): only this hook sees them; `kg pr new --urgent` and `kg pr review --person` read the record.
  recordPersonPrompt(rootOf(sessionId), promptText, new Date(), process.env, transcriptPath);

  // 2. Discover project (cheap fs walk). No project → nothing to inject.
  const project = discoverProject(cliStartDir());
  if (!project) {
    process.exit(0);
    return;
  }

  // The sync conflict notice goes in front of the block, in the same answer; files only, so no daemon and any prompt.
  try { promptNotice = syncConflictText(join(project.kgDir, 'sync')); } catch { /* the block below still goes out */ }

  // 3. Per-session GOAL (north star) — the mid-session anti-drift path. The full goal is printed only when the
  //    injection ledger says so (goal changed, context shrank or grew by KG_GOAL_REFRESH_TOKENS, or size
  //    unknown); KG_GOAL_EVERY_TURN=1 = every prompt. A due goal carries the stale line (lead only). Local file reads, no daemon.
  const lead = !isNonRootCaller(sessionId);
  const goalKey = sessionId ? goalKeyFor(project.kgDir, sessionId, rootOf(sessionId)) : '';
  const goalRecord = sessionId ? freshGoal(project, goalKey) : null;
  const items: HookItem[] = [];
  const checks: string[] = [];
  if (goalRecord) {
    const hash = goalHash(goalPlain(goalRecord));
    const ctxTokens = lastContextTokens(transcriptPath);
    const prev = readInjection(project.kgDir, sessionId);
    const everyTurn = process.env.KG_GOAL_EVERY_TURN === '1';
    const due = everyTurn || shouldInjectGoal(prev, hash, ctxTokens, goalRefreshTokens());
    if (due && !everyTurn && !lead && goalKey !== sessionId && leadGoalChangedOnly(prev, goalKey, hash, ctxTokens, goalRefreshTokens())) {
      // item 40: the lead changed its goal and the teammate's context is still near the last full showing: one pointer line.
      // The record keeps the old ctx_tokens, so the refresh amount still counts from the last full showing.
      writeInjection(project.kgDir, sessionId, hash, prev!.ctx_tokens, goalKey);
      items.push(['Goal', `the lead's goal changed (lead session ${goalKey}); kg goal get shows it`]);
    } else if (due) {
      writeInjection(project.kgDir, sessionId, hash, ctxTokens, goalKey);
      items.push(...goalItems(goalRecord, Date.now(), { cut: PROMPT_GOAL_CUT, owner: goalOwnerFor(sessionId, goalKey) }));
      if (lead) {
        const stale = staleLine(goalRecord, namedBeads(goalRecord, project.kgDir), Date.now());
        if (stale) checks.push(stale);
      }
    }
  }
  // BR-6: a standing rule of the person, for the lead only (never a system message). Only text, never a refusal.
  if (lead && readsAsStandingRule(promptText)) checks.push(goalRecord ? PERSON_RULE_LINE : PERSON_RULE_LINE_NO_GOAL);
  for (const c of checks) items.push(['Check', c]);

  // 4. Hits (BR-11): not for a system message nor a short reply; best-effort daemon search, the goal part above
  //    does not depend on it.
  const emit = (): void => {
    const text = [promptNotice, hookBlock('prompt', items)].filter(Boolean).join('\n\n');
    if (!text) { process.exit(0); return; }
    console.log(promptAnswer(text));
  };
  if (isSystemMessage(promptText) || shouldSkipPrompt(promptText)) { emit(); return; }
  const daemonUrl = await getDaemonUrl(project);
  if (!daemonUrl) {
    // A hook starts no daemon; while kg compact rebuilds the database it says why there are no hits (Epic BR-8).
    const compacting = compactMarkLine(project.kgDir);
    if (compacting) items.push(['Check', compacting]);
    emit();
    return;
  }
  try {
    const res = await fetch(`${daemonUrl}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'knowledge_query',
        params: {
          query: promptText.slice(0, 500),
          filters: { min_confidence: 0.3, limit: 8 },
          client_session_id: sessionId,
        },
        id: 1,
      }),
      signal: AbortSignal.timeout(2500),
    });
    const body = await res.json() as { result?: { chunks: ContextChunkResult[]; total: number } };
    const hits = body.result?.chunks ? promptHits(body.result.chunks, linksSettings(projectSettingsRoots(project)).meaning_floor) : [];
    for (const h of hits) items.push(['Hits', h]);
  } catch {
    // Timeout, connection error: the goal part still goes out, the hits are dropped.
  }
  emit();
}

/** Root session of `sessionId` via the dictionary. Fail-open: the id itself on any error. */
function rootOf(sessionId: string): string {
  try {
    return resolveRoot(sessionId);
  } catch {
    return sessionId;
  }
}

/** F3: the actor key (before any /agent_id) a session's anchor lives under. Fail-open: the root. */
function actorBaseOf(sessionId: string): string {
  try {
    return actorBase(sessionId);
  } catch {
    return rootOf(sessionId);
  }
}

/**
 * WT-1: a hook input that carries agent_id (an in-process subagent: its hooks carry the
 * PARENT's session_id) or a session whose dictionary record has parent_id (a pane teammate)
 * is not the root, and never changes the root's goal. A /clear successor (continues_id) is
 * the root's own continuation, so it IS allowed.
 */
function isNonRootCaller(sessionId: string, agentId?: unknown): boolean {
  if (typeof agentId === 'string' && agentId) return true;
  try {
    return !!readSession(sessionId)?.parent_id;
  } catch {
    return false;
  }
}

/** Item 38: the owner line of the goal a pane teammate reads (its own, or its root's); undefined for the lead. */
function goalOwnerFor(sessionId: string, goalKey: string): string | undefined {
  if (!sessionId || !isNonRootCaller(sessionId)) return undefined;
  return goalOwnerLine(goalKey === sessionId ? 'own' : 'lead', goalKey);
}

/** The short owner word of the edit hook's one goal line; undefined for the lead. */
function goalOwnerWordFor(sessionId: string, goalKey: string): string | undefined {
  if (!sessionId || !isNonRootCaller(sessionId)) return undefined;
  return goalKey === sessionId ? '(yours)' : "(lead's)";
}

/** One block through `hookBlock`; a hook with nothing to say prints nothing. */
function emitBlock(hookEventName: string, name: string, items: HookItem[]): void {
  const text = hookBlock(name, items);
  if (text) emitHookContext(hookEventName, text);
}

/** A hook answer the model sees (stderr of an exit-0 hook is invisible to it). */
function emitHookContext(hookEventName: string, additionalContext: string): void {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext } }));
}

// ============================================================
// Goal command (per-session anti-drift north star)
//   kg goal bind      — PostToolUse(goal_set) hook: write goals/<session>.json
//   kg goal pre-edit  — PreToolUse(Edit/Write) hook: inject goal + anti-drift
//   kg goal set --session <s> [--done <d>] [--non-goals <n>] <goal text...>
//   kg goal get --session <s>
//   kg goal clear --session <s> [--reason <text>]   (archives)
//   kg goal on-close / on-anchor — PostToolUse(issue_close / state_set_context) hooks (W1)
//   kg goal list
// ============================================================

async function readHookStdin(): Promise<Record<string, any>> {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const input = Buffer.concat(chunks).toString('utf-8').trim();
    return input ? JSON.parse(input) : {};
  } catch {
    return {};
  }
}

// Noise/generated files should not trigger a goal reminder or a KG block before every trivial write.
function isExemptEditPath(filePath: string): boolean {
  if (!filePath) return false;
  if (/\/\.knowledge-graph\//.test(filePath)) return true;
  if (/\/(dist|build|out|target|node_modules)\//.test(filePath)) return true;
  if (/\/(\.dart_tool|\.next|\.nuxt|\.turbo|coverage)\//.test(filePath)) return true;
  if (/\.(log|lock|pid|port)$/.test(filePath)) return true;
  if (/\.(g|freezed)\.dart$/.test(filePath)) return true;
  if (/\.(gen|generated|pb)\./.test(filePath)) return true;
  return false;
}

function parseGoalFlags(args: string[]): { session?: string; done?: string; nonGoals?: string; rules?: string; reason?: string; rest: string[] } {
  let session: string | undefined;
  let done: string | undefined;
  let nonGoals: string | undefined;
  let rules: string | undefined;
  let reason: string | undefined;
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--session': session = args[++i]; break;
      case '--done': done = args[++i]; break;
      case '--non-goals': nonGoals = args[++i]; break;
      case '--rules': rules = args[++i]; break;
      case '--reason': reason = args[++i]; break;
      default: rest.push(args[i]); break;
    }
  }
  return { session, done, nonGoals, rules, reason, rest };
}

/** `goal_set` / `goal_clear` (spec 5.6). Root only (WT-1); origin always agent (WT-2). */
function goalBindJob(hook: Record<string, any>): void {
  const sessionId: string = hook.session_id || '';
  const ti = hook.tool_input || {};
  const isClear = String(hook.tool_name || '').endsWith('__goal_clear');
  if (sessionId && (isClear || ti.goal)) {
    const project = discoverProject(cliStartDir());
    if (project) {
      if (isNonRootCaller(sessionId, hook.agent_id)) {
        emitBlock('PostToolUse', 'goal', [['Check', GOAL_NOT_CHANGED_CHECK]]);
      } else if (isClear) {
        const ended = archiveGoal(project.kgDir, rootOf(sessionId), String(ti.reason || '').trim() || 'cleared');
        if (ended?.rules) emitBlock('PostToolUse', 'goal', [['Check', `goal cleared. Its rules: ${ended.rules}`]]);
      } else {
        // Any origin in tool_input is ignored: the MCP path always writes `agent`.
        writeGoal(project.kgDir, rootOf(sessionId), {
          goal: ti.goal,
          done_criteria: ti.done_criteria,
          non_goals: ti.non_goals,
          rules: typeof ti.rules === 'string' ? ti.rules : undefined,
          issue_ref: ti.issue_ref,
        }, { kind: 'agent' });
      }
    }
  }
}

/** `issue_close` (on-close) and `state_set_context` (on-anchor): the W1 goal lifecycle (spec 5.2, 5.3). */
function goalLifecycleJob(hook: Record<string, any>, sub: 'on-close' | 'on-anchor'): void {
  const sessionId: string = hook.session_id || '';
  const env = readEnvelope(hook.tool_response);
  const project = env?.ok === true ? discoverProject(cliStartDir()) : null;
  if (project && env) {
    const ti = hook.tool_input || {};
    const root = goalKeyFor(project.kgDir, sessionId, rootOf(sessionId)); // BR-4: the caller's own goal first, then its root's
    const goal = readGoal(project.kgDir, root);
    if (sub === 'on-close') {
      const ref = String(ti.issue_ref || '').trim();
      // the anchor went with the closed bead, so the local step marker of this actor goes too
      if (env.data?.anchor_cleared === true) clearStepMarker(project.kgDir, sessionId, typeof hook.agent_id === 'string' && hook.agent_id ? hook.agent_id : undefined);
      if (goal && ref && goal.issue_ref === ref) {
        // mech 1: the close of ITS bead ends the goal, whoever closed it (a closed bead is a fact).
        archiveGoal(project.kgDir, root, `bead ${ref} closed`);
        emitBlock('PostToolUse', 'close', [['Check', goalEndedLine(`${ref} closed`, goal.rules)]]);
      } else if (goal && !goal.issue_ref && ref && !isNonRootCaller(sessionId, hook.agent_id)) {
        // BR-4: the lead's close of a named bead of an umbrella goal; the bead being closed counts as closed
        // whatever the sync folder says yet. Others' status comes from the sync folder. Unknown status: no line.
        const named = namedBeads(goal, project.kgDir);
        if (named && named.some((n) => n.ref === ref)) {
          const counted = named.map((n) => (n.ref === ref ? { ...n, closed: true } : n));
          emitBlock('PostToolUse', 'close', [['Check', closeCountLine(goal, counted, Date.now())]]);
        }
      }
      // item 39: every other goal file of a closed bead ends too (a teammate's session is gone); prints nothing
      if (ref) endClosedBeadGoals(project.kgDir, ref);
    } else {
      const ref = typeof ti.current_issue === 'string' ? ti.current_issue.trim() : '';
      const agentId = typeof hook.agent_id === 'string' && hook.agent_id ? hook.agent_id : undefined;
      const items: HookItem[] = [];
      // U2: every caller's step anchor is remembered locally for the pre-edit hook; any other anchor clears it.
      // A call that does not set current_issue leaves the marker alone.
      if (typeof ti.current_issue === 'string') {
        pruneStepMarkers(project.kgDir);
        if (parseStepRef(ref)) {
          writeStepMarker(project.kgDir, sessionId, agentId, ref);
          const v = stepViewOfRef(project.kgDir, project.projectDir, ref);
          const warn = v ? blockedWarning(v) : null;
          if (warn) items.push(['Step', warn]);
        } else clearStepMarker(project.kgDir, sessionId, agentId);
      }
      // A cleared or absent anchor changes nothing; a subagent's or teammate's anchor never
      // touches the goal and gets no goal line (WT-1).
      if (ref && !isNonRootCaller(sessionId, hook.agent_id)) {
        const fam = beadFamily(ref);
        if (!goal) {
          // a step anchor proposes the goal for its EPIC (one goal per epic, not per step)
          const bead = readBeadsFromSync(project.kgDir, [fam])?.get(fam);
          if (!bead || bead.status !== 'closed') items.push(['Check', noGoalOffer(fam, bead?.title)]);
        } else if (goal.issue_ref) {
          if (beadFamily(goal.issue_ref) !== fam) items.push(['Check', goalMismatchLine(goal.issue_ref, ref)]);
        } else {
          // an umbrella goal that names at least one bead and not this one (BR-3)
          const named = namedBeads(goal, project.kgDir);
          if (named && named.length > 0 && !named.some((n) => beadFamily(n.ref) === fam)) items.push(['Check', goalDriftLine(fam)]);
        }
      }
      emitBlock('PostToolUse', 'anchor', items);
    }
  }
}

async function runGoal(): Promise<void> {
  const raw = process.argv.slice(2);
  const gi = raw.indexOf('goal');
  const after = gi >= 0 ? raw.slice(gi + 1) : [];
  const sub = after[0] || '';

  // --- Hook subcommands: must NEVER break the tool flow → always exit 0. ---
  if (sub === 'bind') {
    // PostToolUse on goal_set AND goal_clear. A project that has not run `kg init` still registers this.
    try {
      const hook = await readHookStdin();
      requireHookSession(hook.session_id || '', 'goal bind');
      goalBindJob(hook);
    } catch { /* never break the tool */ }
    process.exit(0);
    return;
  }

  if (sub === 'stop') {
    // board-approvals BR-14: a pending approval question of this session with no live wait blocks the stop once with a reminder.
    try {
      const hook = await readHookStdin();
      const sessionId: string = hook.session_id || '';
      const project = sessionId ? discoverProject(cliStartDir()) : null;
      if (project && !hook.stop_hook_active) {
        try { logTurnStop(join(project.kgDir, 'activity.log'), sessionId); } catch { /* the reminder below still runs */ }
      }
      const answer = project ? stopAnswer(project.kgDir, rootOf(sessionId), hook) : null;
      if (answer) console.log(answer);
    } catch { /* never break the turn */ }
    process.exit(0);
    return;
  }

  if (sub === 'pre-edit') {
    try {
      const hook = await readHookStdin();
      const sessionId: string = hook.session_id || '';
      requireHookSession(sessionId, 'goal pre-edit');
      const filePath: string = (hook.tool_input && hook.tool_input.file_path) || '';
      if (sessionId && !isExemptEditPath(filePath)) {
        const project = discoverProject(cliStartDir());
        const root = rootOf(sessionId);
        const goalKey = project ? goalKeyFor(project.kgDir, sessionId, root) : root; // BR-4
        let goal = project ? freshGoal(project, goalKey) : null;
        const items: HookItem[] = [];
        // WT-6: re-check the goal's bead in the sync folder (local read, no daemon) at most once
        // per KG_GOAL_BEAD_CHECK_MS (10 minutes); a closed or absent bead ends the goal here. It prints nothing:
        // the next session start reports the ending (the last-ending line).
        const now = Date.now();
        if (project && goal?.issue_ref && beadCheckDue(readBeadCheck(project.kgDir, goalKey), now, beadCheckIntervalMs())) {
          writeBeadCheck(project.kgDir, goalKey, now);
          if (endGoalIfBeadGone(project.kgDir, goalKey, goal)) goal = null;
        }
        if (goal) items.push(goalLineItem(goal, goalOwnerWordFor(sessionId, goalKey)));
        // U2: the anchored step, from the local marker and the packet's TODO.md (no openPacket, no git, no daemon).
        if (project) {
          // the actor's own marker, else (a subagent) the session's, else (a /clear successor) the root's
          const agent = typeof hook.agent_id === 'string' && hook.agent_id ? hook.agent_id : undefined;
          const ref = readStepMarker(project.kgDir, sessionId, agent)
            ?? (agent ? readStepMarker(project.kgDir, sessionId) : null)
            ?? (root !== sessionId ? readStepMarker(project.kgDir, root) : null);
          const v = ref ? stepViewOfRef(project.kgDir, project.projectDir, ref) : null;
          // D5: no packet on this branch (or on the target branch): point at kg-work before the first code edit
          // Epic knowle-rh8cloq: the KG is the session's, the branch, packet and path are the edit folder's (a worktree)
          const edit = editFolder(project, { filePath, cwd: typeof hook.cwd === 'string' ? hook.cwd : undefined });
          const nudge = noPacketNudge(edit.project, edit.filePath);
          if (nudge) items.push(['Packet', nudge]);
          if (ref && v) items.push(['Step', stepLine(ref, v)]);
          // module awareness: the card of the module that owns the file, the scope line of the anchored bead (the step's Epic, else the goal's bead)
          const anchored = ref ? beadFamily(ref) : (goal?.issue_ref ?? null);
          for (const m of moduleItems({ project: edit.project, filePath: edit.filePath, sessionId, agentId: agent, beadRef: anchored })) items.push(['Module', m]);
          // consult-push R-2: the file's beads, their decisions and rules, the strong hits (after the lines above)
          // R-3/R-4: once per agent and file, one reason line when the lookup failed; never blocks
          // the 2000 ms budget counts from the hook's start: spentMs is the time since it (performance.timeOrigin), read right here
          const push = await consultPush({ project: edit.project, filePath: edit.filePath, sessionId, agentId: agent, spentMs: performance.now() });
          if (push) items.push(['Push', push]);
        }
        emitBlock('PreToolUse', 'edit', items);
      }
    } catch { /* never break the edit */ }
    process.exit(0);
    return;
  }

  // --- PostToolUse(Bash): the KG block of every tracked file a shell command changed (AC-5, dogfood item 6). Non-blocking, silent on error. ---
  if (sub === 'post-shell') {
    try {
      const hook = await readHookStdin();
      const sessionId: string = hook.session_id || '';
      requireHookSession(sessionId, 'goal post-shell');
      const project = sessionId ? discoverProject(cliStartDir()) : null;
      if (project) {
        const agent = typeof hook.agent_id === 'string' && hook.agent_id ? hook.agent_id : undefined;
        // Epic knowle-rh8cloq: the KG is the session's, the changed files are the command folder's (a worktree)
        const edit = editFolder(project, { cwd: typeof hook.cwd === 'string' ? hook.cwd : undefined });
        // knowle-qvvk5bf: only the files this command wrote (the start mark of its tool_use_id), one 2000 ms budget from the hook's start
        const pushes = shellEditBlocks({ project: edit.project, sessionId, agentId: agent, toolUseId: hook.tool_use_id, spentMs: performance.now(), exempt: isExemptEditPath });
        const checks = localTrailerChecks({ project, command: String(hook.tool_input?.command ?? ''), cwd: typeof hook.cwd === 'string' && hook.cwd ? hook.cwd : cliStartDir() });
        emitBlock('PostToolUse', 'shell', [...pushes.map((t): HookItem => ['Push', t]), ...checks.map((t): HookItem => ['Check', t])]);
      }
    } catch { /* never break the command */ }
    process.exit(0);
    return;
  }

  // --- W1 goal lifecycle hooks (spec 5.2, 5.3). They act only on an `ok: true` envelope
  //     (WT-5) and always exit 0. on-close: PostToolUse issue_close; on-anchor: PostToolUse
  //     state_set_context. ---
  if (sub === 'on-close' || sub === 'on-anchor') {
    try {
      const hook = await readHookStdin();
      requireHookSession(hook.session_id || '', `goal ${sub}`);
      goalLifecycleJob(hook, sub);
    } catch { /* never break the tool */ }
    process.exit(0);
    return;
  }

  // --- Manual subcommands (set/get/clear/list). ---
  const project = discoverProject(cliStartDir());
  if (!project) {
    console.error('No .knowledge-graph/ found. Run `kg init` first.');
    process.exit(1);
    return;
  }
  const { session, done, nonGoals, rules, reason, rest } = parseGoalFlags(after.slice(1));

  switch (sub) {
    case 'set': {
      const sid = requireCliSession(session);
      if (isNonRootCaller(sid)) { console.error(GOAL_NOT_CHANGED_LINE); process.exit(1); return; }
      const goalText = rest.join(' ').trim();
      if (!goalText) { console.error('Error: goal text is required'); process.exit(1); return; }
      // WT-2: `manual` only when a person typed this (stdin is a terminal); an agent's Bash call writes `agent`.
      const record = writeGoal(project.kgDir, rootOf(sid), { goal: goalText, done_criteria: done, non_goals: nonGoals, rules },
        originForCliSet(process.stdin.isTTY));
      console.log(`Goal set for session ${record.session_id}:`);
      console.log(hookBlock('goal', goalItems(record, Date.now())));
      break;
    }
    case 'get': {
      const sid = requireCliSession(session);
      const record = readGoal(project.kgDir, goalKeyFor(project.kgDir, sid, rootOf(sid)));
      if (!record) { console.log(`No goal set for session ${sid}.`); break; }
      console.log(JSON.stringify(record, null, 2));
      break;
    }
    case 'clear': {
      const sid = requireCliSession(session);
      if (isNonRootCaller(sid)) { console.error(GOAL_NOT_CHANGED_LINE); process.exit(1); return; }
      const ended = archiveGoal(project.kgDir, rootOf(sid), reason?.trim() || 'cleared by kg goal clear');
      console.log(ended ? `Archived goal for session ${sid} (${ended.end_reason}).` : `No goal to clear for session ${sid}.`);
      break;
    }
    case 'list': {
      const sessions = listGoalSessions(project.kgDir);
      if (sessions.length === 0) { console.log('No session goals set.'); break; }
      for (const s of sessions) {
        const record = readGoal(project.kgDir, s);
        console.log(`- ${s}: ${record ? record.goal : '(unreadable)'}`);
      }
      break;
    }
    default:
      console.error('Usage: kg goal <set|get|clear|list|bind|pre-edit|post-shell|on-close|on-anchor> [options]');
      process.exit(1);
  }
}

// ============================================================
// Session dictionary command (machine-wide, ~/.knowledge-graph/sessions/)
//   kg session audit                    — PostToolUse(mcp__knowledge-graph__.*) hook
//   kg session list [--all]             — sessions, newest first (--all incl. archived)
//   kg session show <id>                — one record + root_id + chain
//   kg session set <id> key=value ...   — edit fields (empty value or null deletes the field)
//   kg session repair [--dry-run]       — point every parent_id/continues_id at its resolved root
// ============================================================

function extractText(resp: unknown): string {
  if (typeof resp === 'string') return resp;
  if (Array.isArray(resp)) {
    for (const b of resp) { const t = extractText(b); if (t) return t; }
    return '';
  }
  if (resp && typeof resp === 'object') {
    const o = resp as Record<string, unknown>;
    if (typeof o.text === 'string') return o.text;
    if (o.content !== undefined) return extractText(o.content);
  }
  return '';
}

/** The KG `{ok, data}` envelope inside an MCP tool_response, or null when it does not parse (WT-5). */
function readEnvelope(resp: unknown): { ok: boolean; data?: any } | null {
  try {
    const env = JSON.parse(extractText(resp));
    return env && typeof env === 'object' && typeof env.ok === 'boolean' ? env : null;
  } catch {
    return null;
  }
}

const REF_KEYS =['id', 'issue_ref', 'ref', 'chunk_id', 'source_id', 'target_id', 'supersedes_id', 'current_issue', 'duplicate_of'];

function collectRefs(...sources: unknown[]): string[] {
  const out = new Set<string>();
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const k of REF_KEYS) {
      const v = (src as Record<string, unknown>)[k];
      if (typeof v === 'string' && v.trim()) out.add(v.trim());
    }
  }
  return [...out].slice(0, 50);
}

function formatSessionRow(r: Record<string, unknown> & { id: string }): string {
  const root = rootOf(r.id);
  const bits = [
    r.id,
    r.name ? `"${r.name}"` : '',
    root !== r.id ? `-> root ${root}` : '(root)',
    r.status && r.status !== 'active' ? `[${r.status}]` : '',
    r.last_seen ? `seen ${r.last_seen}` : '',
  ].filter(Boolean);
  return `- ${bits.join('  ')}`;
}

/** One line per KG tool call in the root session's audit file. */
function sessionAuditJob(hook: Record<string, any>): void {
  const sid: string = hook.session_id || '';
  const toolName: string = hook.tool_name || '';
  const prefix = 'mcp__knowledge-graph__';
  if (sid && toolName.startsWith(prefix)) {
    let ok = true;
    let data: unknown = null;
    try {
      const env = JSON.parse(extractText(hook.tool_response));
      if (env && typeof env === 'object' && 'ok' in env) { ok = env.ok === true; data = env.data; }
    } catch { /* non-envelope response (e.g. SDK validation error) */
      if (hook.tool_response?.is_error || hook.tool_response?.isError) ok = false;
    }
    appendAudit({
      ts: new Date().toISOString(),
      session_id: sid,
      root_id: rootOf(sid),
      agent_id: hook.agent_id ?? null,
      agent_type: hook.agent_type ?? null,
      tool: toolName.slice(prefix.length),
      ok,
      refs: collectRefs(hook.tool_input, data),
    });
  }
}

async function runSession(): Promise<void> {
  const raw = process.argv.slice(2);
  const si = raw.indexOf('session');
  let after = si >= 0 ? raw.slice(si + 1) : [];
  // `--session <id>` names the target session for show/set (else CLAUDE_CODE_SESSION_ID).
  let sessionFlag: string | undefined;
  const sf = after.indexOf('--session');
  if (sf >= 0) { sessionFlag = after[sf + 1]; after = [...after.slice(0, sf), ...after.slice(sf + 2)]; }
  const sub = after[0] || '';

  // --- Hook: exit 0 on internal errors (never break the tool flow); a MISSING session_id exits 1. ---
  if (sub === 'audit') {
    try {
      const hook = await readHookStdin();
      requireHookSession(hook.session_id || '', 'session audit');
      sessionAuditJob(hook);
    } catch (e) {
      log('session audit hook failed (non-fatal):', e);
    }
    process.exit(0);
    return;
  }

  switch (sub) {
    case 'list': {
      const all = after.includes('--all');
      const rows = listSessions().filter((r) => all || r.status !== 'archived');
      if (rows.length === 0) { console.log('No sessions in the dictionary.'); break; }
      console.log(`Sessions in ${sessionsDir()}:`);
      for (const r of rows) console.log(formatSessionRow(r));
      break;
    }
    case 'show': {
      const id = after[1] || requireCliSession(sessionFlag);
      const rec = readSession(id);
      if (!rec) { console.error(`No session ${id} in the dictionary.`); process.exit(1); return; }
      const { root, chain, cycle, dangling } = resolveRootDetailed(id);
      console.log(JSON.stringify({ ...rec, root_id: root, chain, ...(cycle ? { cycle: true } : {}), ...(dangling ? { dangling: true } : {}) }, null, 2));
      break;
    }
    case 'set': {
      // `kg session set <id> k=v ...`, or `kg session set k=v ...` for the current/--session one.
      const idGiven = !!after[1] && !after[1].includes('=');
      const id = idGiven ? after[1] : requireCliSession(sessionFlag);
      const pairs = after.slice(idGiven ? 2 : 1);
      if (pairs.length === 0) { console.error('Usage: kg session set [<id>] key=value ...   (empty value or null deletes the field)'); process.exit(1); return; }
      const fields: Record<string, unknown> = {};
      for (const kv of pairs) {
        const eq = kv.indexOf('=');
        if (eq <= 0) { console.error(`Bad argument "${kv}" — expected key=value`); process.exit(1); return; }
        const v = kv.slice(eq + 1);
        fields[kv.slice(0, eq)] = v === 'null' || v === '' ? null : v; // empty or null clears the field
      }
      const { record, warning } = updateSession(id, fields);
      if (warning) console.error(`Warning: ${warning}`);
      console.log(JSON.stringify({ ...record, root_id: resolveRoot(record.id) }, null, 2));
      break;
    }
    case 'repair': {
      const dry = after.includes('--dry-run');
      const changes = repairSessions(sessionsDir(), dry);
      for (const c of changes) console.log(`${dry ? 'would set' : 'set'} ${c.id}.${c.field}: ${c.from} -> ${c.to}`);
      console.log(`${changes.length} link(s) ${dry ? 'would be rewritten (dry run, nothing written)' : 'rewritten'} in ${sessionsDir()}`);
      break;
    }
    default:
      console.error('Usage: kg session <list|show|set|repair|audit> [options]');
      process.exit(1);
  }
}

// ============================================================
// kg hook post-tool — the one PostToolUse registration for mcp__knowledge-graph__.* (through kg-run.sh).
// The goal job of the tool that ran, then the audit line; each is caught on its own. Always exit 0.
// ============================================================

async function runHook(sub: string): Promise<void> {
  if (sub !== 'post-tool') { console.error('Usage: kg hook post-tool'); process.exit(1); return; }
  try {
    const hook = await readHookStdin();
    requireHookSession(hook.session_id || '', 'hook post-tool');
    const tool = String(hook.tool_name || '').replace(/^mcp__knowledge-graph__/, '');
    const jobs: Array<() => void> = [];
    if (tool === 'goal_set' || tool === 'goal_clear') jobs.push(() => goalBindJob(hook));
    if (tool === 'issue_close') jobs.push(() => goalLifecycleJob(hook, 'on-close'));
    if (tool === 'state_set_context') jobs.push(() => goalLifecycleJob(hook, 'on-anchor'));
    jobs.push(() => sessionAuditJob(hook));
    for (const job of jobs) {
      try { job(); } catch (e) { log(`hook post-tool: a job of ${tool} failed (non-fatal):`, e); }
    }
  } catch { /* unreadable input: never break the tool */ }
  process.exit(0);
}

// ============================================================
// Setup/Remove skills commands
// ============================================================

function getSkillsSourceDir(): string {
  return join(homedir(), '.knowledge-graph', 'skills');
}

async function runSetupSkills(parsed: ParsedArgs): Promise<void> {
  const root = requireWorkDir();
  console.log('Installing KG skills at .claude/skills/<name>/SKILL.md...\n');
  installAndPrint(root, 'skill', !!parsed.overwrite, parsed.force);
  console.log('\nRestart Claude Code to activate skills.');
}

async function runRemoveSkills(): Promise<void> {
  const root = projectRootOrCwd();
  const { rmSync } = await import('fs');
  let removed = 0;
  for (const e of readArtifactList(artifactsDir())) {
    if (e.kind !== 'skill') continue;
    const dir = join(root, dirname(e.target));
    if (!existsSync(dir)) continue;
    rmSync(dir, { recursive: true, force: true });
    console.log(`  - ${dirname(e.target)}: removed`);
    removed++;
  }
  console.log(`\n${removed} skills removed.`);
}

// ============================================================
// CLI list / query helpers
// ============================================================

/**
 * Get the daemon URL from the port file without starting a new daemon.
 * Returns null if no daemon is running.
 */
async function getDaemonUrl(project: ProjectInfo, limit: AbortSignal = AbortSignal.timeout(2000)): Promise<string | null> {
  if (!existsSync(project.daemonPortFile)) return null;
  const port = parseInt(readFileSync(project.daemonPortFile, 'utf-8').trim(), 10);
  if (!(port > 0)) return null;
  const url = `http://127.0.0.1:${port}`;
  try {
    const res = await fetch(`${url}/health`, { signal: limit });
    const health = await res.json() as { status: string; project_id: string };
    if (health.status === 'ok' && health.project_id === project.projectId) {
      return url;
    }
  } catch { /* daemon unreachable */ }
  return null;
}

/** The limit of a call that a command typed by a person makes: a repair of the database does not use it up. */
const commandLimit = (project: ProjectInfo, ms: number): AbortSignal => repairAwareTimeout(project.dbPath, ms);

/**
 * The daemon URL for a command that needs one (list, query, sync export/import/resolve): the running daemon, else start the
 * project's daemon (a linked worktree maps to the main checkout's project, so it is that daemon). One stderr line says so;
 * a failed start says why and exits 1. Hooks never call this: they use getDaemonUrl and skip silently (Epic knowle-8fcunma).
 */
async function getOrStartDaemon(project: ProjectInfo, parsed: ParsedArgs): Promise<string> {
  const running = await getDaemonUrl(project, commandLimit(project, 2000));
  if (running) return running;
  console.error(`Starting the KG daemon for ${project.projectName}`);
  updateLastAccessed(project.projectId);
  const config = resolveConfig(parsed);
  config.db.path = project.dbPath;
  try {
    return await ensureDaemon(project, config);
  } catch (e) {
    console.error(`Failed to start daemon: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

// ============================================================
// List command
// ============================================================

async function runList(parsed: ParsedArgs): Promise<void> {
  const clientSession = requireCliSession(cliExplicitSession);
  const project = discoverProject(cliStartDir());
  if (!project) {
    console.error('No .knowledge-graph/ found. Run `kg init` first.');
    process.exit(1);
  }

  // Get daemon URL
  const daemonUrl = await getOrStartDaemon(project, parsed);

  // Build filters
  const filters: Record<string, string> = {};
  if (parsed.domain) filters.domain = parsed.domain;
  if (parsed.category) filters.category = parsed.category;
  if (parsed.lifecycle) filters.lifecycle = parsed.lifecycle;

  try {
    const res = await fetch(`${daemonUrl}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'knowledge_list',
        // Ask for everything and cut here: the daemon's `total` counts the rows after its own limit.
        params: { filters, limit: ALL_ITEMS, client_session_id: clientSession },
        id: 1,
      }),
      signal: commandLimit(project, 5000),
    });
    const body = await res.json() as { result?: { chunks: any[] }; error?: { message: string } };

    if (body.error) {
      console.error(`Error: ${body.error.message}`);
      process.exit(1);
    }


    const allChunks = body.result?.chunks ?? [];
    if (allChunks.length === 0) {
      console.log('No chunks found.');
      return;
    }
    const shown = parsed.limit ?? 50;
    const chunks = allChunks.slice(0, shown);

    // Print table header
    const dim = '\x1b[2m';
    const reset = '\x1b[0m';
    const bold = '\x1b[1m';
    console.log(`\n${bold}${'ID'.padEnd(10)} ${'Domain'.padEnd(22)} ${'Category'.padEnd(10)} ${'Lifecycle'.padEnd(11)} ${'Conf'.padEnd(6)} Summary${reset}`);
    console.log(`${dim}${'─'.repeat(90)}${reset}`);

    for (const c of chunks) {
      const id = (c.id || '').slice(0, 8);
      const domain = (c.domain || '').slice(0, 20).padEnd(22);
      const category = (c.category || '').padEnd(10);
      const lifecycle = (c.lifecycle || '').padEnd(11);
      const conf = (c.effective_confidence ?? c.confidence ?? 0).toFixed(2).padEnd(6);
      const summary = (c.summary || '').slice(0, 50);
      console.log(`${dim}${id.padEnd(10)}${reset} ${domain} ${category} ${lifecycle} ${conf} ${summary}`);
    }

    console.log(`\n${dim}${chunks.length} chunk(s)${reset}`);
    if (allChunks.length > chunks.length) {
      console.log(`${dim}showing ${chunks.length} of ${allChunks.length}; --limit N to see more${reset}`);
    }
    console.log('');
  } catch (e) {
    console.error(`Failed to connect to daemon: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

// ============================================================
// Query command
// ============================================================

/** The prompt hook shows Done when and Not in scope to this many characters (Epic knowle-gmk6t27, item bh); session start and `kg goal get` show all. */
const PROMPT_GOAL_CUT = 300;

const ISSUE_USAGE = 'usage: kg issue show <ref>';

/** `kg issue show <ref>` (Epic knowle-gmk6t27, item at): the bead and its linked chunks, from the daemon's issue_show (the MCP tool's data). */
async function runIssue(parsed: ParsedArgs): Promise<void> {
  const [sub, ref, ...extra] = parsed.positionalArgs;
  if (sub !== 'show' || !ref || extra.length > 0) {
    console.error(ISSUE_USAGE);
    process.exit(2);
    return;
  }
  const clientSession = requireCliSession(cliExplicitSession);
  const project = discoverProject(cliStartDir());
  if (!project) {
    console.error('No .knowledge-graph/ found. Run `kg init` first.');
    process.exit(1);
  }
  const daemonUrl = await getOrStartDaemon(project, parsed);
  const res = await fetch(`${daemonUrl}/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'issue_show', params: { issue_ref: ref, client_session_id: clientSession }, id: 1 }),
    signal: commandLimit(project, 10000),
  });
  const body = await res.json() as {
    result?: { issue: { issue_ref: string; title: string; status: string; priority: string; blocked_by?: string[]; description?: string }; linked: Array<{ id: string; category: string; summary: string; doubt?: string }> };
    error?: { message: string };
  };
  if (body.error || !body.result) {
    const msg = body.error?.message ?? 'no answer';
    console.error(/not found/i.test(msg) ? `kg issue show: ${ref} not found` : `Error: ${msg}`);
    process.exit(1);
    return;
  }
  const { issue, linked } = body.result;
  console.log(`${issue.issue_ref} [${issue.status}, ${issue.priority}] ${issue.title}`);
  if (issue.blocked_by?.length) console.log(`blocked by: ${issue.blocked_by.join(', ')}`);
  console.log('');
  console.log((issue.description ?? '').trimEnd());
  if (linked.length > 0) {
    console.log('');
    console.log('linked:');
    for (const c of linked) console.log(`${c.id.slice(0, 8)} ${c.category} ${c.summary}${doubtSuffix(c.doubt)}`);
  }
}

async function runQuery(parsed: ParsedArgs): Promise<void> {
  const clientSession = requireCliSession(cliExplicitSession);
  const project = discoverProject(cliStartDir());
  if (!project) {
    console.error('No .knowledge-graph/ found. Run `kg init` first.');
    process.exit(1);
  }

  const queryText = parsed.positionalArgs.join(' ').trim();
  if (!queryText) {
    console.error('Usage: kg query <topic> [--domain <domain>]');
    process.exit(1);
  }

  const daemonUrl = await getOrStartDaemon(project, parsed);

  const filters: Record<string, string> = {};
  if (parsed.domain) filters.domain = parsed.domain;

  try {
    const res = await fetch(`${daemonUrl}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'knowledge_query',
        params: { query: queryText, filters, client_session_id: clientSession },
        id: 1,
      }),
      signal: commandLimit(project, 10000),
    });
    const body = await res.json() as { result?: { chunks: any[]; total: number; governing_rules?: any[] }; error?: { message: string } };

    if (body.error) {
      console.error(`Error: ${body.error.message}`);
      process.exit(1);
    }


    const results = body.result?.chunks ?? [];
    if (results.length === 0) {
      console.log(`No results for "${queryText}".`);
      return;
    }

    const dim = '\x1b[2m';
    const reset = '\x1b[0m';
    const bold = '\x1b[1m';
    const cyan = '\x1b[36m';

    console.log(`\n${bold}Results for "${queryText}"${reset} (${results.length} hits)\n`);

    for (const r of results) {
      const meta = r.metadata ?? {};
      const score = (r.score ?? 0).toFixed(3);
      const domain = meta.domain || '';
      const category = meta.category || '';
      const summary = meta.summary || '';
      const content = (r.content || '').slice(0, 120);
      console.log(`  ${cyan}${score}${reset}  ${bold}[${domain}]${reset} ${dim}(${category})${reset} ${summary}${doubtSuffix(r.doubt)}`);
      if (content) {
        console.log(`         ${dim}${content}${reset}`);
      }
      console.log('');
    }

    const rules: Array<{ summary?: string; category?: string; confidence?: number; content?: string; doubt?: string }> = body.result?.governing_rules ?? [];
    if (rules.length > 0) {
      console.log(`${bold}Governing rules:${reset}`);
      for (const g of rules) {
        console.log(`  ${cyan}${(g.confidence ?? 0).toFixed(2)}${reset}  ${dim}(${g.category ?? ''})${reset} ${g.summary ?? ''}${doubtSuffix(g.doubt)}`);
        const gc = (g.content || '').slice(0, 120);
        if (gc) console.log(`         ${dim}${gc}${reset}`);
      }
      console.log('');
    }
  } catch (e) {
    console.error(`Failed to connect to daemon: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

// ============================================================
// Sync commands
// ============================================================

async function runSyncStatus(): Promise<void> {
  const project = discoverProject(cliStartDir());
  if (!project) {
    console.error('No .knowledge-graph/ found. Run `kg init` first.');
    process.exit(1);
  }

  const syncDir = join(project.kgDir, 'sync');
  const manifestPath = join(syncDir, 'manifest.json');
  const chunksDir = join(syncDir, 'chunks');
  const edgesDir = join(syncDir, 'edges');

  const bold = '\x1b[1m';
  const dim = '\x1b[2m';
  const reset = '\x1b[0m';

  console.log(`\n${bold}KG Sync Status${reset}\n`);
  console.log(`  Sync directory: ${syncDir}/`);

  // Count chunk files
  let chunkCount = 0;
  if (existsSync(chunksDir)) {
    chunkCount = readdirSync(chunksDir).filter(f => f.endsWith('.json')).length;
  }
  console.log(`  Chunks tracked: ${chunkCount}`);

  // Count edge files
  let edgeCount = 0;
  if (existsSync(edgesDir)) {
    edgeCount = readdirSync(edgesDir).filter(f => f.endsWith('.json')).length;
  }
  console.log(`  Edges tracked:  ${edgeCount}`);

  // Read manifest for timestamps
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
      const lastExport = manifest.last_export_at || '(never)';
      const lastImport = manifest.last_import_at || '(never)';
      console.log(`  Last export:    ${lastExport}`);
      console.log(`  Last import:    ${lastImport}`);
    } catch {
      console.log(`  ${dim}Manifest unreadable${reset}`);
    }
  } else {
    console.log(`  Last export:    (never)`);
    console.log(`  Last import:    (never)`);
  }

  // Team readiness 6: what sync could not do (sync/.status.json, written by the daemon; no daemon call here)
  const problems = [...formatStatusLines(readStatus(syncDir)), ...formatConflictLines(syncDir)];
  if (problems.length === 0) {
    console.log(`  Problems:       none`);
  } else {
    console.log(`\n  ${bold}Problems${reset}`);
    for (const line of problems) console.log(`  ${line}`);
  }

  console.log('');
}

async function runSyncExport(parsed: ParsedArgs): Promise<void> {
  const clientSession = requireCliSession(cliExplicitSession);
  const project = discoverProject(cliStartDir());
  if (!project) {
    console.error('No .knowledge-graph/ found. Run `kg init` first.');
    process.exit(1);
  }

  const daemonUrl = await getOrStartDaemon(project, parsed);

  const bold = '\x1b[1m';
  const dim = '\x1b[2m';
  const reset = '\x1b[0m';

  try {
    const res = await fetch(`${daemonUrl}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'sync_export',
        params: { dry_run: parsed.dryRun, client_session_id: clientSession },
        id: 1,
      }),
      signal: commandLimit(project, 30000),
    });
    const body = await res.json() as {
      result?: { chunks: number; edges: number; dry_run: boolean };
      error?: { message: string };
    };

    if (body.error) {
      console.error(`Error: ${body.error.message}`);
      process.exit(1);
    }

    const r = body.result!;
    if (r.dry_run) {
      console.log(`\n${bold}Sync Export (dry run)${reset}\n`);
      console.log(`  Would export ${r.chunks} chunks and ${r.edges} edges to sync/`);
      console.log(`  ${dim}Run without --dry-run to write files.${reset}`);
    } else {
      console.log(`\n${bold}Sync Export${reset}\n`);
      console.log(`  Exported ${r.chunks} chunks and ${r.edges} edges to sync/`);
    }
    console.log('');
  } catch (e) {
    console.error(`Failed to connect to daemon: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

async function runSyncImport(parsed: ParsedArgs): Promise<void> {
  const clientSession = requireCliSession(cliExplicitSession);
  const project = discoverProject(cliStartDir());
  if (!project) {
    console.error('No .knowledge-graph/ found. Run `kg init` first.');
    process.exit(1);
  }

  const daemonUrl = await getOrStartDaemon(project, parsed);

  const bold = '\x1b[1m';
  const dim = '\x1b[2m';
  const yellow = '\x1b[33m';
  const reset = '\x1b[0m';

  try {
    const res = await fetch(`${daemonUrl}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'sync_import',
        params: { client_session_id: clientSession },
        id: 1,
      }),
      signal: commandLimit(project, 120000), // Imports can be slow (embedding)
    });
    const body = await res.json() as {
      result?: {
        new_chunks: number;
        updated_chunks: number;
        deleted_chunks: number;
        blocked_chunks: Array<{
          sync_id: string;
          summary: string;
          kind: string;
          fields: string[];
          local_updated: string;
          remote_updated: string;
        }>;
        new_edges: number;
        removed_edges: number;
        relinked_chunks: number;
        deferred?: string[];
      };
      error?: { message: string };
    };

    if (body.error) {
      console.error(`Error: ${body.error.message}`);
      process.exit(1);
    }

    const r = body.result!;
    console.log(`\n${bold}Sync Import${reset}\n`);
    console.log(`  New chunks:     ${r.new_chunks}`);
    console.log(`  Updated chunks: ${r.updated_chunks}`);
    console.log(`  Deleted chunks: ${r.deleted_chunks}`);
    console.log(`  New edges:      ${r.new_edges}`);
    console.log(`  Relinked:       ${r.relinked_chunks}`);
    if ((r.deferred?.length ?? 0) > 0) {
      console.log(`  ${yellow}Deferred:       ${r.deferred!.length} (embedding failed; retried at the next KG call, at most every 30 s)${reset}`);
    }

    if (r.blocked_chunks.length > 0) {
      console.log(`  ${yellow}Held back:        ${r.blocked_chunks.length}${reset}`);
      console.log('');

      // Print conflict report
      const { formatConflictReport } = await import('./sync/index.js');
      const report = formatConflictReport(r.blocked_chunks);
      console.log(report);
      console.log(`${dim}Non-conflicting chunks imported successfully.${reset}`);
    }
    console.log('');
  } catch (e) {
    console.error(`Failed to connect to daemon: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

async function runSyncResolve(parsed: ParsedArgs): Promise<void> {
  const clientSession = requireCliSession(cliExplicitSession);
  const project = discoverProject(cliStartDir());
  if (!project) {
    console.error('No .knowledge-graph/ found. Run `kg init` first.');
    process.exit(1);
  }

  // Parse: kg sync resolve <sync_id> <keep-local|accept-remote>
  // positionalArgs[0] = 'status'|'export'|'import'|'resolve' (subcommand already consumed)
  // After command='sync', positionalArgs = ['resolve', '<sync_id>', '<action>']
  // But the dispatcher already extracted subcommand. So remaining args are:
  const syncId = parsed.positionalArgs[1]; // after subcommand
  const action = parsed.positionalArgs[2];

  if (!syncId || !action) {
    console.error('Usage: kg sync resolve <sync_id> <keep-local|accept-remote>');
    process.exit(1);
  }

  if (action !== 'keep-local' && action !== 'accept-remote') {
    console.error(`Invalid action "${action}". Must be "keep-local" or "accept-remote".`);
    process.exit(1);
  }

  const daemonUrl = await getOrStartDaemon(project, parsed);

  const bold = '\x1b[1m';
  const reset = '\x1b[0m';

  try {
    const res = await fetch(`${daemonUrl}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'sync_resolve',
        params: { sync_id: syncId, action, client_session_id: clientSession },
        id: 1,
      }),
      signal: commandLimit(project, 15000),
    });
    const body = await res.json() as {
      result?: { sync_id: string; action: string; kind: string; summary: string };
      error?: { message: string };
    };

    if (body.error) {
      console.error(`Error: ${body.error.message}`);
      process.exit(1);
    }

    const r = body.result!;
    console.log(`\n${bold}Sync Resolve${reset}\n`);
    console.log(`Resolved ${r.sync_id} (${r.kind}): ${r.action}`);
    console.log(`  Summary:   ${r.summary}`);
    console.log('');
  } catch (e) {
    console.error(`Failed to connect to daemon: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

// ============================================================
// Import memory-bank command (Module M7 — migration importer)
// ============================================================

/**
 * Ingest an existing flat-file memory-bank so adopting the KG feature isn't a
 * cold start. Parses a decisionLog.md into individual decision entries and
 * records each via the `decision_record` RPC (Chunk table, dedup bypassed).
 *
 * Runs through the daemon — it owns the DB lock. If no daemon is running, one is
 * spawned via ensureDaemon() so the import can proceed unattended.
 */
async function runImportMemoryBank(parsed: ParsedArgs): Promise<void> {
  const clientSession = requireCliSession(cliExplicitSession);
  const project = discoverProject(cliStartDir());
  if (!project) {
    console.error('No .knowledge-graph/ found. Run `kg init` first.');
    process.exit(1);
  }

  const rawPath = parsed.positionalArgs.join(' ').trim();
  if (!rawPath) {
    console.error('Usage: kg import-memory-bank <path-to-memory-bank-dir-or-decisionLog.md>');
    process.exit(1);
  }

  // 1. Resolve the target file: directory → look for decisionLog.md; file → use it.
  const resolved = rawPath.startsWith('/') ? rawPath : join(process.cwd(), rawPath);
  if (!existsSync(resolved)) {
    console.error(`Path not found: ${resolved}`);
    process.exit(1);
  }

  let decisionFile = resolved;
  if (statSync(resolved).isDirectory()) {
    const candidate = join(resolved, 'decisionLog.md');
    if (!existsSync(candidate)) {
      console.error(`No decisionLog.md found in directory: ${resolved}`);
      console.error('Point at the file directly if it has a different name.');
      process.exit(1);
    }
    decisionFile = candidate;
  }

  // 2. Parse markdown into decision entries.
  const { parseDecisionLog } = await import('./tools/import-memory-bank.js');
  let markdown: string;
  try {
    markdown = readFileSync(decisionFile, 'utf-8');
  } catch (e) {
    console.error(`Failed to read ${decisionFile}: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }

  const decisions = parseDecisionLog(markdown);
  if (decisions.length === 0) {
    console.log(`No decision sections (## headings) found in ${decisionFile}. Nothing to import.`);
    return;
  }

  console.log(`Parsed ${decisions.length} decision(s) from ${decisionFile}.`);

  // 3. Ensure the daemon is running (it owns the DB) — spawn if needed.
  let daemonUrl = await getDaemonUrl(project, commandLimit(project, 2000));
  if (!daemonUrl) {
    console.log('Daemon not running — starting it...');
    updateLastAccessed(project.projectId);
    const config = resolveConfig(parsed);
    config.db.path = project.dbPath;
    try {
      daemonUrl = await ensureDaemon(project, config);
    } catch (e) {
      console.error(`Failed to start daemon: ${e instanceof Error ? e.message : String(e)}`);
      console.error('Start it manually with `kg serve` and retry.');
      process.exit(1);
    }
  }

  // 4. Record each decision via JSON-RPC. Per-call timeout accounts for embedding latency.
  let imported = 0;
  let skipped = 0;
  for (const d of decisions) {
    try {
      const res = await fetch(`${daemonUrl}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: 'decision_record',
          params: {
            content: d.content,
            summary: d.title.slice(0, 200),
            domain: 'imported-decisions',
            keywords: d.keywords,
            importance: 'medium',
            work: ['none'],
            client_session_id: clientSession,
          },
          id: imported + skipped + 1,
        }),
        signal: commandLimit(project, 30000),
      });
      const body = await res.json() as { result?: { id: string }; error?: { message: string } };
      if (body.error) {
        skipped++;
        console.error(`  skipped: "${d.title.slice(0, 60)}" — ${body.error.message}`);
      } else {
        imported++;
      }
    } catch (e) {
      skipped++;
      console.error(`  skipped: "${d.title.slice(0, 60)}" — ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 5. Summary.
  const bold = '\x1b[1m';
  const reset = '\x1b[0m';
  console.log('');
  console.log(`${bold}Imported ${imported} decisions from ${decisionFile}${reset}` + (skipped > 0 ? ` (${skipped} skipped)` : ''));
  console.log('Note: re-running will create duplicates; decisions bypass dedup by design.');
  console.log('');
}

// ============================================================
// Main dispatcher
// ============================================================

// `pr`, `settings`, `goal` and `session` parse their own arguments, so they are
// dispatched before parseArgs, which reads any positional holding ':' as serve:PORT
// and exits ("kg goal get \"fix a:b\"" used to die with "Invalid port number").
// `links` too (links spec 7.3: `kg links --text "TypeError: x"`).
const EARLY_COMMANDS = new Set(['pr', 'change', 'settings', 'goal', 'session', 'links', 'promises', 'board', 'projects']);
const wantsHelp = rawArgs.includes('-h') || rawArgs.includes('--help');
const parsed: ParsedArgs = EARLY_COMMANDS.has(rawArgs[0] ?? '') && !(wantsHelp && (rawArgs[0] === 'goal' || rawArgs[0] === 'session'))
  ? { command: rawArgs[0], keepData: false, force: false, dryRun: false, help: false, version: false, positionalArgs: rawArgs.slice(1) }
  : parseArgs();

if (parsed.help) {
  printHelp();
  process.exit(0);
}

if (parsed.version) {
  printVersion();
  process.exit(0);
}

// Linked worktree of a project (worktree-shared KG): its main checkout's project is used. A newer main kg_format
// refuses every command (BR-8); kg init and kg setup-hooks --local write nothing there (setup-hooks and setup-skills install into the worktree's own folder).
if (parsed.command && parsed.command !== 'setup' && parsed.command !== 'board') {
  const wtProject = discoverProject(cliStartDir(), true);
  const wtRefusal = worktreeFormatRefusal(wtProject)
    ?? (wtProject && (parsed.command === 'init' || (parsed.command === 'setup-hooks' && parsed.local)) ? worktreeWriteRefusal(wtProject, parsed.command + (parsed.local ? ' --local' : '')) : null);
  if (wtRefusal) {
    console.error(wtRefusal);
    process.exit(1);
  }
}

// A process that a hook starts keeps its own limits: no repair of the database makes it wait (`kg pr gate --hook` says so itself).
const GOAL_HOOKS = ['bind', 'stop', 'pre-edit', 'post-shell', 'on-close', 'on-anchor'];
const hookSub = process.argv[process.argv.indexOf(parsed.command) + 1] ?? '';
if (['prime', 'context', 'hook'].includes(parsed.command) || (parsed.command === 'goal' && GOAL_HOOKS.includes(hookSub)) || (parsed.command === 'session' && hookSub === 'audit')) keepPlainLimits();

switch (parsed.command) {
  case 'serve':
    runServe(parsed).catch((e) => {
      console.error('Fatal error:', e);
      process.exit(1);
    });
    break;

  case 'compact':
    runCompact(parsed).catch((e) => {
      console.error('Compact failed:', e);
      process.exit(1);
    });
    break;

  case 'stop':
    runStop().catch((e) => {
      console.error('Stop failed:', e);
      process.exit(1);
    });
    break;

  case 'status':
    runStatus().catch((e) => {
      console.error('Status failed:', e);
      process.exit(1);
    });
    break;

  case 'init':
    runInit(parsed).catch((e) => {
      console.error('Init failed:', e);
      process.exit(1);
    });
    break;

  case 'serve-standalone':
    runServeStandalone(parsed).catch((e) => {
      console.error('Serve-standalone failed:', e);
      process.exit(1);
    });
    break;

  case 'setup':
    runSetup(parsed).catch((e) => {
      console.error('Setup failed:', e);
      process.exit(1);
    });
    break;

  case 'doctor':
    runDoctor(parsed).catch((e) => {
      console.error('Doctor failed:', e);
      process.exit(1);
    });
    break;

  case 'reset-db':
    runResetDb(parsed).catch((e) => {
      console.error('Reset DB failed:', e);
      process.exit(1);
    });
    break;

  case 'uninstall':
    runUninstall(parsed).catch((e) => {
      console.error('Uninstall failed:', e);
      process.exit(1);
    });
    break;

  case 'setup-hooks':
    runSetupHooks(parsed).catch((e) => {
      console.error('Setup hooks failed:', e);
      process.exit(1);
    });
    break;

  case 'remove-hooks':
    runRemoveHooks().catch((e) => {
      console.error('Remove hooks failed:', e);
      process.exit(1);
    });
    break;

  case 'setup-skills':
    runSetupSkills(parsed).catch((e) => {
      console.error('Setup skills failed:', e);
      process.exit(1);
    });
    break;

  case 'remove-skills':
    runRemoveSkills().catch((e) => {
      console.error('Remove skills failed:', e);
      process.exit(1);
    });
    break;

  case 'logs':
    runLogs().catch((e) => {
      console.error('Logs failed:', e);
      process.exit(1);
    });
    break;

  case 'prime':
    runPrime().catch((e) => {
      console.error('Prime failed:', e);
      process.exit(1);
    });
    break;

  case 'list':
    runList(parsed).catch((e) => {
      console.error('List failed:', e);
      process.exit(1);
    });
    break;

  case 'issue':
    runIssue(parsed).catch((e) => {
      console.error('Issue failed:', e);
      process.exit(1);
    });
    break;

  case 'query':
    runQuery(parsed).catch((e) => {
      console.error('Query failed:', e);
      process.exit(1);
    });
    break;

  case 'context':
    runContext().catch(() => {
      if (!promptNotice) process.exit(0);
      process.stdout.write(`${promptAnswer(promptNotice)}\n`, () => process.exit(0));
    });
    break;

  case 'pr':
  case 'change':
  case 'settings':
    runPrCli(rawArgs).then((code) => process.exit(code)).catch((e) => {
      console.error(`kg ${parsed.command === 'settings' ? 'settings' : 'change'} failed:`, e);
      process.exit(4);
    });
    break;

  case 'links':
    runLinksCli(rawArgs).then((code) => process.exit(code)).catch((e) => {
      console.error('kg links failed:', e);
      process.exit(4);
    });
    break;

  case 'board':
    runBoardCli(rawArgs).then((code) => { if (code !== null) process.exit(code); }).catch((e) => {
      console.error('kg board failed:', e);
      process.exit(4);
    });
    break;

  case 'projects':
    // close-asks is the PR module's (M10), so projects-cli (M02) does not import it; a wrong argument gets the usage there
    if (rawArgs.length === 2 && rawArgs[1] === 'close-asks') {
      for (const line of closeAsks()) console.log(line);
      process.exit(0);
    }
    process.exit(runProjectsCli(rawArgs));
    break;

  case 'promises':
    runPromisesCli(rawArgs).then((code) => process.exit(code)).catch((e) => {
      console.error('kg promises failed:', e);
      process.exit(4);
    });
    break;

  case 'goal':
    // Hook subcommands (bind/pre-edit) self-exit 0; manual subcommands exit 1 on error.
    runGoal().catch(() => process.exit(1));
    break;

  case 'hook':
    runHook(parsed.positionalArgs[0] || '').catch(() => process.exit(1));
    break;

  case 'session':
    // audit hook self-exits 0; manual subcommands exit 1 on error.
    runSession().catch(() => process.exit(1));
    break;

  case 'import-memory-bank':
    runImportMemoryBank(parsed).catch((e) => {
      console.error('Import failed:', e);
      process.exit(1);
    });
    break;

  case 'sync': {
    const subcommand = parsed.positionalArgs[0] || '';
    switch (subcommand) {
      case 'status':
        runSyncStatus().catch((e) => {
          console.error('Sync status failed:', e);
          process.exit(1);
        });
        break;
      case 'export':
        runSyncExport(parsed).catch((e) => {
          console.error('Sync export failed:', e);
          process.exit(1);
        });
        break;
      case 'import':
        runSyncImport(parsed).catch((e) => {
          console.error('Sync import failed:', e);
          process.exit(1);
        });
        break;
      case 'resolve':
        runSyncResolve(parsed).catch((e) => {
          console.error('Sync resolve failed:', e);
          process.exit(1);
        });
        break;
      default:
        if (subcommand) {
          console.error(`Unknown sync subcommand: "${subcommand}"`);
        } else {
          console.error('Missing sync subcommand.');
        }
        console.error('Available: sync status, sync export [--dry-run], sync import, sync resolve <id> <action>');
        process.exit(1);
    }
    break;
  }

  case '':
    printHelp();
    process.exit(0);

  default:
    console.error(`Unknown command: ${parsed.command}`);
    printHelp();
    process.exit(1);
}
