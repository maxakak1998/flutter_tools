#!/usr/bin/env node

/**
 * Daemon process — owns the KuzuDB lock, serves JSON-RPC over HTTP,
 * hosts the dashboard, and auto-shuts down after idle timeout.
 *
 * Spawned by daemon-manager.ts via child_process.fork() with detached: true.
 */

import { createServer, IncomingMessage, ServerResponse } from 'http';
import { unlinkSync, existsSync, readFileSync, readdirSync, rmSync, statSync } from 'fs';
import { join, basename, dirname } from 'path';
import { createCore, CoreComponents } from './core.js';
import { parseRpcRequest, formatResult, formatError } from './rpc.js';
import { startupAnswer, IMPORTING_ERROR_CODE, type ImportProgress } from './import-progress.js';
import { KnowledgeConfig } from './config.js';
import { log, logError, setFileLogger, DAEMON_SHUTTING_DOWN_MESSAGE, LOCK_LOST_EXIT, type DomainStatsCache } from './types.js';
import { FileLogger, parseLogLevel } from './logger.js';
import { randomUUID } from 'crypto';
import { createCacheManager } from './cache.js';
import { DashboardServer } from './dashboard/server.js';
import { handleQuery } from './tools/query.js';
import { handleStore } from './tools/store.js';
import { guardRefusal } from './tools/guards.js';
import { applyLocalhostCors, isHttpRequestError, readRequestBody } from './http-utils.js';
import { AsyncMutex } from './async-mutex.js';
import { compactMarkLine } from './storage/compact.js';

import { handleLink } from './tools/link.js';
import { handleList } from './tools/list.js';
import { handleDelete } from './tools/delete.js';
import { handleEvolve } from './tools/evolve.js';
import { handleValidate } from './tools/validate.js';
import { handlePromote } from './tools/promote.js';
import { handleBriefing } from './tools/briefing.js';
import { handleExport } from './tools/export.js';
import { handleIngest } from './tools/ingest.js';
import { handleLifeStore } from './tools/life-store.js';
import { handleDecisionRecord } from './tools/decision.js';
import { recordDecisionWithWork, handleDecisionSetWork, linkDecisionToBeads } from './tools/decision-work.js';
import { handleGoalSet, handleGoalClear } from './tools/goal.js';
import { closeCapture, captureLine, type CaptureCount } from './close-capture.js';
import { handleIssueCreate, handleIssueUpdate, handleIssueClose, handleIssueList, handleIssueShow, handleIssueText, handleIssueBriefs, handleIssueLink, handleIssueOrphans, handleIssueReady, handleIssueStale, handleIssueRelate, handleIssueRelatedBase, autoLinkToIssue, betterBeadWarning, findByRef } from './tools/issue.js';
import { handleIssueStepsSync } from './tools/issue-steps.js';
import { linksSettings } from './links/config.js';
import { resolveAnchor } from './tools/state-context.js';
import { handleAttachmentAdd, handleAttachmentList, handleAttachmentRemove, handleAttachmentGc } from './tools/attachment.js';
import { handleLifeFeedback } from './tools/life-feedback.js';
import { handleLifeDraftSkill } from './tools/life-draft-skill.js';
import { handleStateSetContext, handleStateGetContext } from './tools/state-context.js';
import { handleStateSavePlan, handleStateGetPlan } from './tools/state-plan.js';
import { handleStateTaskUpsert, handleStateTaskList } from './tools/state-task.js';
import { handleStateCheckpoint, handleStateResume } from './tools/state-checkpoint.js';
import { handleStatePrune, handleStateEvictOrphans } from './tools/state-prune.js';
import { handleStateCompact } from './tools/state-compact.js';
import { handleStateProjection, invalidateProjection } from './engine/projection.js';
import { createAutoExporter, drainAndFlush, queueEvolveExports } from './sync/auto-export.js';
import type { IStorage } from './storage/interface.js';
import { migrateV1toV2 } from './sync/migrate.js';
import { DEFERRED_RETRY_MS, DeferredRetry, importAllFlushed, importIfNewer, importPulled, ollamaProbe, resolveConflict } from './sync/import.js';
import { doubtLine, doubtSuffix } from './verdicts.js';
import { adoptKnownExtras } from './sync/sync-base.js';
import { exportAll } from './sync/export.js';
import { formatConflictReport } from './sync/merge.js';
import { raiseProjectFormat, writeGuardFor } from './sync/kg-format.js';
import { KG_FORMAT } from './version.js';
import { writeFileWhole } from './sync/write-file.js';
import { MISSING_CLIENT_SESSION_ID_MESSAGE } from './session-store.js';
import { resolveChunkIdParams } from './tools/chunk-id.js';
import { showRelated } from './links/show-related.js';
import { ALL_ITEMS } from './storage/interface.js';

// Default newest-N active_context/event rows per session protected from
// compaction. Opportunistic compaction only triggers past 2x this window.
const STATE_COMPACT_KEEP_RECENT = 50;

// How often the session registry drops clients whose process is gone (env override
// for tests), and how long shutdown waits for the in-flight RPC before closing storage.
const SESSION_REAP_INTERVAL_MS = parseInt(process.env.KG_SESSION_REAP_MS || '60000', 10);
const SHUTDOWN_DRAIN_TIMEOUT_MS = 10_000;
/** Warning for knowledge_store, life_store and decision_record when no bead is anchored. */
const NO_ANCHOR_WARNING = 'No current_issue anchor set — this chunk is an orphan (not linked to any issue). If it belongs to a bug/task, call state_set_context{current_issue: <ref>} before capturing so it joins the closed loop.';
// Test-only: artificial delay inside the startup-import mutex slot (scripts/daemon-integration-test.ts).
const STARTUP_IMPORT_TEST_DELAY_MS = parseInt(process.env.KG_TEST_STARTUP_IMPORT_DELAY_MS || '0', 10);

// ============================================================
// Main daemon entry point
// ============================================================

/** The program that started this daemon has no other view of it: it gets the reason before the end. */
async function endFailedStart(e: unknown, code: number): Promise<never> {
  const startError = e instanceof Error ? e.message : String(e);
  if (process.send && process.connected) await new Promise<void>((sent) => { process.send!({ startError }, () => sent()); });
  process.exit(code);
}

async function daemonMain(): Promise<void> {
  const configJson = process.env.KG_DAEMON_CONFIG;
  const kgDir = process.env.KG_PROJECT_DIR;
  const projectId = process.env.KG_PROJECT_ID;

  if (!configJson || !kgDir || !projectId) {
    log('Daemon: missing required env vars (KG_DAEMON_CONFIG, KG_PROJECT_DIR, KG_PROJECT_ID)');
    process.exit(1);
  }

  const config: KnowledgeConfig = JSON.parse(configJson);

  // The log file is open before anything opens the database: a daemon's stderr goes nowhere, so a failed save and its
  // repair during the start are seen here only.
  const fileLogger = new FileLogger(join(kgDir, 'logs'), {
    maxBytes: config.logging.maxFileSize,
    maxFiles: config.logging.maxFiles,
    minLevel: parseLogLevel(config.logging.level),
  });
  fileLogger.init();
  setFileLogger(fileLogger);

  // A `kg compact` rebuild holds the database file: start nothing that would open it (item 56).
  const compacting = compactMarkLine(kgDir);
  if (compacting) {
    logError(compacting);
    await endFailedStart(compacting, 1);
  }
  // Project name = basename of the dir containing .knowledge-graph — used as the
  // kg beads issue-ref prefix (e.g. "upcoz-mobile" → "upcozm-a3f9").
  const projectName = basename(dirname(kgDir));
  const portFile = join(kgDir, 'daemon.port');
  const pidFile = join(kgDir, 'daemon.pid');
  const idleTimeoutMs = parseInt(process.env.KG_IDLE_TIMEOUT_MS || '300000', 10);

  fileLogger.info('daemon', `Starting — project=${projectId}, port_range=${process.env.KG_PORT_RANGE_START || '0'}, idle=${idleTimeoutMs}ms`);

  let core: CoreComponents;
  try {
    core = await createCore(config, process.env.KG_CONFIG_PATH);
  } catch (e) {
    logError('Daemon: failed to initialize core:', e);
    // Another process holds the database (kuzu names it): the starter then waits for that one (daemon-manager.ts).
    await endFailedStart(e, /Could not set lock on file/.test(String(e)) ? LOCK_LOST_EXIT : 1);
    return;
  }

  const { storage, embedder, retriever, linker, eventBus, entityRegistry } = core;

  // RPC mutex: serializes all tool handler calls to prevent KuzuDB connection races.
  // KuzuDB's Node.js binding doesn't support overlapping async queries on a single Connection.
  const rpcMutex = new AsyncMutex();

  const cacheManager = createCacheManager(kgDir);
  cacheManager.ensureDir();

  // A database that holds no shared note reads every shared file, whatever the manifest says (`kg reset-db`, a database
  // removed by hand). Judged before anything of this start writes into it. The mark stays until a reading has ended, so
  // one that was cut short is finished at the next start.
  const readingMark = `${config.db.path}.reading`;
  let readAll = false;
  try {
    const chunkFiles = join(kgDir, 'sync', 'chunks');
    if (existsSync(chunkFiles) && readdirSync(chunkFiles).some((f) => f.endsWith('.json'))) {
      readAll = existsSync(readingMark)
        || !(await storage.listChunks({}, ALL_ITEMS)).some((c) => c.layer !== 'operational' && c.layer !== 'entity-index');
      if (readAll) writeFileWhole(readingMark, '');
    }
  } catch (e) {
    log('Sync: could not judge whether the database holds the shared notes (non-fatal):', e);
  }

  // Upgrade: fields an older build kept in sync_extra move into their columns, before any request or import reads them.
  try {
    await adoptKnownExtras(storage, join(kgDir, 'sync'));
  } catch (e) {
    log('Sync field adoption failed (non-fatal):', e);
  }

  // Startup purge: delete expired refuted operational chunks (TTL-based garbage collection)
  try {
    const ttlMs = config.operational.refutedTtlDays * 24 * 60 * 60 * 1000;
    const cutoff = new Date(Date.now() - ttlMs).toISOString();
    // kept limit: the cleanup of refuted learnings looks at the first 1000 only; the rest wait for a later pass
    const candidates = await storage.listChunks({ layer: 'operational', lifecycle: 'refuted' }, 1000);
    let purged = 0;
    for (const chunk of candidates) {
      const lastTouched = chunk.last_validated_at || chunk.updated_at;
      if (lastTouched && lastTouched <= cutoff) {
        await storage.deleteChunk(chunk.id);
        purged++;
      }
    }
    if (purged > 0) log(`Startup purge: deleted ${purged} expired operational chunks`);
  } catch (e) {
    log('Startup purge failed (non-fatal):', e);
  }

  // ============================================================
  // Sync: migration + delta import + auto-exporter
  // ============================================================

  const syncDir = join(kgDir, 'sync');
  const projectConfigPath = join(kgDir, 'config.json');

  // Team readiness R9: raise the project's kg_format to this build's (one line in the committed config,
  // carried by the next KG commit); an older kg then refuses to write here instead of dropping fields.
  try {
    if (raiseProjectFormat(projectConfigPath, KG_FORMAT)) fileLogger.info('sync', `kg_format raised to ${KG_FORMAT}`);
  } catch (e) {
    log('kg_format raise failed (non-fatal):', e);
  }
  const writeGuard = writeGuardFor(projectConfigPath, KG_FORMAT);

  // 1. Migration check: if config version is 1, migrate to v2 (backfill sync_ids, initial export)
  try {
    const projectConfig = JSON.parse(readFileSync(projectConfigPath, 'utf-8'));
    if (!projectConfig.version || projectConfig.version === 1) {
      const migrationResult = await migrateV1toV2(storage, syncDir, projectConfigPath);
      log(`Sync migration v1->v2: backfilled ${migrationResult.backfilled_sync_ids} sync_ids, exported ${migrationResult.exported_chunks} chunks, ${migrationResult.exported_edges} edges`);
      fileLogger.info('sync', `Migration v1->v2 complete: ${migrationResult.backfilled_sync_ids} sync_ids, ${migrationResult.exported_chunks} chunks, ${migrationResult.exported_edges} edges`);
    }
  } catch (e) {
    log('Sync migration check failed (non-fatal):', e);
  }

  // 2. Delta import: if sync/ exists and has files newer than last_import_at, run import.
  //    Deliberately NOT awaited here: on a ~3000-file sync dir importAll takes 40-130s,
  //    and a daemon that is not listening yet makes every client's ensureDaemon() give up
  //    after 15s. It is started right after server.listen() (see startupImport below),
  //    under the RPC mutex, so the daemon answers /health immediately.
  async function runStartupDeltaImport(): Promise<void> {
    try {
      const t0 = Date.now();
      // R7: a missing manifest means "never imported" (a fresh clone imports everything).
      const importResult = await importPulled(autoExporter, syncDir, storage, embedder, linker, config, {
        writeGuard,
        all: readAll,
        // "importing N of M": stored as given; startupAnswer decides whether it is long. The first report (done 0) means the count is known.
        onProgress: (p) => { startupProgress = p; settleImportKnown(); },
      });
      deferredRetry.noteImport(importResult);
      if (readAll && importResult && importResult.deferred.length === 0) rmSync(readingMark, { force: true });
      if (!importResult) {
        log('Sync: no newer sync files detected, skipping import');
        return;
      }
      log(`Sync import: ${importResult.new_chunks} new, ${importResult.updated_chunks} updated, ${importResult.deleted_chunks} deleted, ${importResult.blocked_chunks.length} blocked, ${importResult.new_edges} edges, ${importResult.relinked_chunks} relinked`);
      fileLogger.info('sync', `Delta import: ${importResult.new_chunks} new, ${importResult.updated_chunks} updated, ${importResult.deleted_chunks} deleted, ${importResult.blocked_chunks.length} blocked (${Date.now() - t0}ms, after listen)`);

      // Print sync conflict report (unsuppressible)
      if (importResult.blocked_chunks.length > 0) {
        const report = formatConflictReport(importResult.blocked_chunks);
        log(`\nSYNC IMPORT: ${importResult.new_chunks} new, ${importResult.updated_chunks} updated, ${importResult.deleted_chunks} deleted, ${importResult.blocked_chunks.length} BLOCKED`);
        log(report);
        log('Non-conflicting chunks imported successfully.\n');
        fileLogger.warn('sync', `Sync conflicts held: ${importResult.blocked_chunks.length} chunks blocked`);
      }
    } catch (e) {
      log('Sync delta import failed (non-fatal):', e);
    }
  }

  // R8: chunks an import deferred (embedding failed) are retried at most once per 30 s, for reads and writes
  // alike, behind a short Ollama probe; an import that deferred counts as an attempt (index decision 2).
  const deferredRetry = new DeferredRetry(
    Date.now,
    ollamaProbe(config.ollama.url, config.ollama.model),
    Number(process.env.KG_DEFERRED_RETRY_MS) > 0 ? Number(process.env.KG_DEFERRED_RETRY_MS) : DEFERRED_RETRY_MS,
  );
  async function retryDeferredIfDue(where: string): Promise<void> {
    try {
      const r = await deferredRetry.runIfDue(syncDir, storage, embedder, linker, { writeGuard });
      if (r) fileLogger.info('sync', `${where}: deferred retry: ${r.new_chunks} new, ${r.updated_chunks} updated, ${r.deferred.length} still deferred`);
    } catch (e) {
      log('Sync deferred retry failed (non-fatal):', e);
    }
  }

  // 3. Create auto-exporter for mutation-driven sync
  //    - runExclusive: the debounced flush takes the RPC mutex (never runs mid-import).
  //    - beforeWrite: merge files a git pull brought in before any export overwrites them
  //      (issue_*/decision_record/attachment_* never trigger the knowledge_* auto-import).
  const autoExporter = createAutoExporter(storage, syncDir, {
    runExclusive: (fn) => rpcMutex.runExclusive(fn),
    writeGuard,
    beforeWrite: async (protectSyncIds) => {
      const r = await importIfNewer(syncDir, storage, embedder, linker, config, { protectSyncIds, writeGuard });
      deferredRetry.noteImport(r);
      if (r) log(`Sync: pre-export import of pulled files: ${r.new_chunks} new, ${r.updated_chunks} updated, ${r.deleted_chunks} deleted`);
    },
  });

  // A bead write answers after its file is written: a review reads the file when the daemon does not answer (knowle-qmww4fj).
  // A flush that fails never fails the write; `sync_behind` tells the caller.
  async function exportBeads(ids: string[]): Promise<{ sync_behind?: string }> {
    if (ids.length === 0) return {};
    const behind = "the change is saved, but the bead's file in the sync folder is not up to date, so a review may read the older text";
    const failed = (message: string) => ({ sync_behind: `${behind} (${message}) | fix: remove that cause; the next KG write then writes the file` });
    for (const id of ids) autoExporter.queueChunkExport(id);
    try {
      await autoExporter.flush();
    } catch (e) {
      log('exportBeads: flush failed:', e);
      return failed(e instanceof Error ? e.message : String(e));
    }
    if (autoExporter.emptyTextChunkIds().some((id) => ids.includes(id))) {
      return { sync_behind: `${behind} (the bead's text in the database is empty) | fix: write its title and description again` };
    }
    const error = ids.map((id) => autoExporter.writeError(id)).find((m) => m !== undefined);
    if (error !== undefined) return failed(error);
    return autoExporter.pendingChunkIds().some((id) => ids.includes(id)) ? { sync_behind: `${behind} | fix: kg sync status names the cause` } : {};
  }

  /** A bead write that throws after it saved a bead still writes that bead's file, and says so when it cannot. */
  async function writingBeads<T>(run: (store: IStorage) => Promise<T>): Promise<T> {
    const written = new Set<string>();
    const store = new Proxy(storage, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (typeof value !== 'function') return value;
        return (...args: any[]) => {
          if (key === 'createChunk') written.add(args[0].id);
          if (key === 'updateChunk') written.add(args[0]);
          return value.apply(target, args);
        };
      },
    });
    try {
      return await run(store);
    } catch (e) {
      const { sync_behind } = await exportBeads([...written]);
      if (sync_behind && e instanceof Error) e.message += `; ${sync_behind}`;
      throw e;
    }
  }

  // Spec 6: chunks a previous daemon could not export are still in the database; queue them again.
  try {
    const n = await autoExporter.requeueFailed();
    if (n > 0) fileLogger.warn('sync', `Re-queued ${n} chunk(s) a previous run could not export`);
  } catch (e) {
    log('Sync re-queue of failed exports failed (non-fatal):', e);
  }

  const lifecycleOrder: Record<string, number> = {
    refuted: 0,
    hypothesis: 1,
    active: 2,
    validated: 3,
    promoted: 4,
    canonical: 5,
  };

  let cacheRegenTimer: ReturnType<typeof setTimeout> | null = null;

  async function regenerateDomainStatsCache(): Promise<void> {
    try {
      const [stats, allChunks] = await rpcMutex.runExclusive(() =>
        Promise.all([
          storage.getStats(),
          storage.listChunks({}, ALL_ITEMS),
        ])
      );
      // Exclude operational/entity-index layers from domain stats cache
      const chunks = allChunks.filter(c => c.layer !== 'operational' && c.layer !== 'entity-index');

      const domains = new Map<string, {
        name: string;
        chunk_count: number;
        top_lifecycle: string;
        confidence_sum: number;
      }>();

      for (const chunk of chunks) {
        const key = chunk.domain || 'unknown';
        const existing = domains.get(key) ?? {
          name: key,
          chunk_count: 0,
          top_lifecycle: chunk.lifecycle,
          confidence_sum: 0,
        };
        existing.chunk_count += 1;
        existing.confidence_sum += chunk.confidence;
        if ((lifecycleOrder[chunk.lifecycle] ?? -1) > (lifecycleOrder[existing.top_lifecycle] ?? -1)) {
          existing.top_lifecycle = chunk.lifecycle;
        }
        domains.set(key, existing);
      }

      const payload: DomainStatsCache = {
        domains: Array.from(domains.values())
          .map((domain) => ({
            name: domain.name,
            chunk_count: domain.chunk_count,
            top_lifecycle: domain.top_lifecycle,
            avg_confidence: domain.chunk_count > 0
              ? Math.round((domain.confidence_sum / domain.chunk_count) * 1000) / 1000
              : 0,
          }))
          .sort((a, b) => b.chunk_count - a.chunk_count || a.name.localeCompare(b.name)),
        total_chunks: stats.total_chunks,
        total_edges: stats.total_edges,
        generated_at: new Date().toISOString(),
      };

      cacheManager.write('domain-stats.json', payload);
    } catch (e) {
      log('Daemon: domain stats cache regen failed:', e);
    }
  }

  function scheduleCacheRegen(): void {
    if (cacheRegenTimer) clearTimeout(cacheRegenTimer);
    cacheRegenTimer = setTimeout(() => {
      void regenerateDomainStatsCache();
    }, 300);
  }

  // Dashboard (reuse existing DashboardServer for API routes)
  const dashboard = new DashboardServer(storage, embedder, retriever, eventBus, rpcMutex);

  // Register dashboard triggers for pipeline visualization. They do not pass dispatchRpc, so each one retries here, as a call does.
  const trigger = (name: string, run: Parameters<typeof dashboard.registerTrigger>[1]): void =>
    dashboard.registerTrigger(name, (params) => {
      autoExporter.retryFailed();
      return run(params);
    });
  trigger('query', async (params) => {
    const { query, filters } = params as { query: string; filters?: Record<string, unknown> };
    const requestId = randomUUID();
    const onStep = eventBus.makeStepEmitter(requestId, 'query');
    onStep('start', `Query: "${query.slice(0, 60)}"`);
    const t0 = performance.now();
    const result = await handleQuery(retriever, query, filters as any, onStep);
    onStep('complete', `${result.total} results`, { duration_ms: Math.round(performance.now() - t0), result_count: result.total });
    return result;
  });

  trigger('store', async (params) => {
    const { content, metadata } = params as { content: string; metadata: Record<string, unknown> };
    const requestId = randomUUID();
    const onStep = eventBus.makeStepEmitter(requestId, 'store');
    onStep('start', `Store: "${(metadata.summary as string || '').slice(0, 50)}"`);
    const t0 = performance.now();
    const result = await handleStore(storage, embedder, linker, content, metadata as any, onStep, config.dedup.similarityThreshold, config.learning.hypothesisInitialConfidence, config.domains.aliases, config.domains.canonical, entityRegistry);
    scheduleCacheRegen();
    onStep('complete', `Stored ${result.id}`, { duration_ms: Math.round(performance.now() - t0), id: result.id, auto_links: result.auto_links.length });
    return result;
  });

  trigger('evolve', async (params) => {
    const { id, new_content, new_metadata, reason } = params as { id: string; new_content: string; new_metadata?: Record<string, unknown>; reason: string };
    const requestId = randomUUID();
    const onStep = eventBus.makeStepEmitter(requestId, 'evolve');
    onStep('start', `Evolve: ${id.slice(0, 8)}...`);
    const t0 = performance.now();
    const result = await handleEvolve(storage, embedder, linker, id, new_content, new_metadata as any, reason, onStep, config.domains.aliases, entityRegistry);
    scheduleCacheRegen();
    onStep('complete', `Evolved to v${result.version}`, { duration_ms: Math.round(performance.now() - t0), version: result.version });
    return result;
  });

  trigger('validate', async (params) => {
    const { id, action, evidence, context, evidence_kind } = params as { id: string; action: 'confirm' | 'refute'; evidence?: string; context?: string; evidence_kind?: string };
    const result = await handleValidate(storage, id, action, config.learning, evidence, context, { kind: evidence_kind, by: 'dashboard' });
    scheduleCacheRegen();
    autoExporter.queueChunkExport(result.id);
    return result;
  });

  trigger('promote', async (params) => {
    const { id, reason, new_category, new_importance } = params as { id: string; reason: string; new_category?: any; new_importance?: any };
    const result = await handlePromote(storage, id, reason, new_category, new_importance);
    scheduleCacheRegen();
    return result;
  });

  trigger('briefing', async (params) => {
    const topDomains = typeof params.top_domains === 'number' ? params.top_domains : config.briefing.topDomains;
    const recentDays = typeof params.recent_days === 'number' ? params.recent_days : config.briefing.recentDays;
    return await handleBriefing(storage, config.learning.decayRates, topDomains, recentDays, cacheManager);
  });

  trigger('ingest', async (params) => {
    const { content, source, domain_hint } = params as { content: string; source?: string; domain_hint?: string };
    const requestId = randomUUID();
    const onStep = eventBus.makeStepEmitter(requestId, 'ingest');
    onStep('start', `Ingest: ${content.slice(0, 60)}`);
    const t0 = performance.now();
    const result = await handleIngest(storage, embedder, content, source, domain_hint, config.dedup.similarityThreshold);
    onStep('complete', `${result.stats.total_segments} segments`, {
      duration_ms: Math.round(performance.now() - t0),
      total_segments: result.stats.total_segments,
      duplicates: result.stats.duplicates,
    });
    return result;
  });

  // Client tracking + idle shutdown.
  // Lightweight session registry keyed on the client-minted session_id.
  // `anonymousCount` preserves backward-compat with older clients that connect
  // without a session_id (they fall back to plain counter behavior).
  // `connectedAt` is set on /rpc/connect; `lastSeen` advances on every RPC the
  // session makes, so other modules (e.g. M9 projection) can distinguish a live,
  // active session from one that connected long ago and went quiet.
  // `pid` is the client process id sent on /rpc/connect. MCP clients usually die
  // without a /rpc/disconnect (Claude Code closes the pipe or kills the process —
  // the 2026-10-27 log held 374 connects vs 1 disconnect), so the registry only ever
  // grew and `clients` was inflated (13 vs ~3 real sessions) and blocked idle
  // shutdown. reapDeadSessions() drops entries whose pid is gone.
  const sessions = new Map<string, { connectedAt: number; lastSeen: number; pid?: number }>();
  let anonymousCount = 0;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  // Item 66 of dogfood 10: the idle countdown restarts at the end of every /rpc call and never fires during one.
  let callsInFlight = 0;
  const startTime = Date.now();
  // Set by shutdown(); new RPCs are refused fast with DAEMON_SHUTTING_DOWN_MESSAGE.
  let shuttingDown = false;
  // Startup delta import state, reported on /health (see runStartupDeltaImport).
  let startupImportState: 'pending' | 'running' | 'done' = 'pending';
  // Progress of the startup import's chunks to compute (src/import-progress.ts); null before the count and after the import.
  let startupProgress: ImportProgress | null = null;
  // Settles once it is known whether the import is long (the count is in) or that it is over: a call queued before that races it.
  let settleImportKnown!: () => void;
  const importKnown = new Promise<void>((resolve) => { settleImportKnown = resolve; });

  // Total active clients = tracked sessions + anonymous (session-less) clients.
  function activeClientCount(): number {
    return sessions.size + anonymousCount;
  }

  // Snapshot of the currently-connected sessions for lifecycle queries.
  function listActiveSessions(): Array<{ session_id: string; connectedAt: number; last_seen: number }> {
    return Array.from(sessions.entries()).map(([session_id, info]) => ({
      session_id,
      connectedAt: info.connectedAt,
      last_seen: info.lastSeen,
    }));
  }

  function resetIdleTimer() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
  }

  function startIdleTimer() {
    resetIdleTimer();
    idleTimer = setTimeout(async () => {
      // TR6 P1: never idle out during the startup import (a fresh clone's first import takes minutes).
      // The import's finally block restarts the timer, so the normal rule applies once it is done.
      if (startupImportState !== 'done') return;
      // A call is running, or a client registered: not idle. The end of the call (or the client leaving) re-arms the timer.
      if (callsInFlight > 0 || activeClientCount() > 0) return;
      log(`Daemon: idle for ${idleTimeoutMs / 1000}s with no clients, shutting down`);
      await shutdown();
    }, idleTimeoutMs);
  }

  // Drop sessions whose client process no longer exists. Sessions without a pid
  // (older clients) are kept — there is no way to probe them.
  function reapDeadSessions(): void {
    let reaped = 0;
    for (const [id, info] of sessions) {
      if (info.pid && !isPidAlive(info.pid)) {
        sessions.delete(id);
        reaped++;
      }
    }
    if (reaped > 0) {
      log(`Daemon: reaped ${reaped} dead client session(s) (total: ${activeClientCount()})`);
      if (activeClientCount() <= 0 && !idleTimer) startIdleTimer();
    }
  }
  const reapInterval = setInterval(reapDeadSessions, SESSION_REAP_INTERVAL_MS);
  reapInterval.unref();

  // Start idle timer immediately (no clients yet)
  startIdleTimer();

  // ============================================================
  // RPC dispatch — maps tool names to handler calls
  // ============================================================

  // Auto-import cooldown: avoid scanning filesystem on every tool call
  let lastSyncCheckMs = 0;
  const SYNC_CHECK_COOLDOWN_MS = 30_000; // 30 seconds
  let syncImportInFlight: Promise<void> | null = null;

  /**
   * Check for newer sync files and auto-import if needed.
   * Debounced to avoid scanning filesystem on every RPC call.
   * Only runs for knowledge_* tool methods, skipped for connect/disconnect/shutdown.
   */
  async function autoImportIfStale(force = false): Promise<void> {
    const now = Date.now();
    if (!force && now - lastSyncCheckMs < SYNC_CHECK_COOLDOWN_MS) return;
    lastSyncCheckMs = now;

    // Serialize: if an import is already running, wait for it
    if (syncImportInFlight) {
      await syncImportInFlight;
      return;
    }

    try {
      syncImportInFlight = (async () => {
        try {
          const importResult = await importPulled(autoExporter, syncDir, storage, embedder, linker, config, { writeGuard });
          deferredRetry.noteImport(importResult);
          if (importResult) {
            log(`Sync auto-import: ${importResult.new_chunks} new, ${importResult.updated_chunks} updated, ${importResult.deleted_chunks} deleted, ${importResult.blocked_chunks.length} blocked`);
            fileLogger.info('sync', `Auto-import: ${importResult.new_chunks} new, ${importResult.updated_chunks} updated, ${importResult.deleted_chunks} deleted, ${importResult.blocked_chunks.length} blocked`);
            if (importResult.blocked_chunks.length > 0) {
              fileLogger.warn('sync', `Auto-import sync conflicts held: ${importResult.blocked_chunks.length} chunks blocked`);
            }
          }
          await retryDeferredIfDue('auto-import');
        } catch (e) {
          log('Sync auto-import failed (non-fatal):', e);
          fileLogger.warn('sync', `Auto-import failed: ${e}`);
        } finally {
          syncImportInFlight = null;
        }
      })();
      await syncImportInFlight;
    } catch (e) {
      log('Sync auto-import check failed (non-fatal):', e);
    }
  }

  /**
   * Team readiness R2: every call that writes knowledge imports pulled files first, with no cooldown, so
   * a change is never made on a stale copy and then overwritten by the pre-export import. Reads keep the
   * 30 s cooldown for knowledge_* (decision 9 adds the four methods built after the spec).
   */
  const MUTATING_METHODS = new Set([
    'knowledge_store', 'knowledge_evolve', 'knowledge_delete', 'knowledge_validate', 'knowledge_promote', 'knowledge_link',
    'decision_record', 'decision_set_work',
    'issue_create', 'issue_update', 'issue_close', 'issue_link', 'issue_steps_sync', 'issue_relate',
    'attachment_add', 'attachment_remove', 'attachment_gc',
  ]);

  async function dispatchRpc(method: string, params: any): Promise<unknown> {
    // STRICT identity: every tool RPC must carry the caller's real session id.
    // (connect/disconnect/shutdown/health/dashboard are not routed through here.)
    if (typeof params?.client_session_id !== 'string' || !params.client_session_id.trim()) {
      throw new Error(MISSING_CLIENT_SESSION_ID_MESSAGE);
    }
    // F3 (C2): the ACTOR owns anchor + focus trail (root, teammate id, or root/agent_id). Old clients and
    // the CLI send no actor_id, so they act as the root (today's behaviour). Tasks, plans, goal stay root-keyed.
    // `root_session_id` (always sent by the client) keeps the root when `session_id` was repointed at the
    // actor (state_get_context default); old clients and the CLI send only `session_id`.
    const rootSessionId: string = params.root_session_id || params.session_id || '';
    const actor: string = (typeof params.actor_id === 'string' && params.actor_id) || rootSessionId;
    const anchorRef = async (): Promise<string | null> =>
      (await resolveAnchor(storage, actor, rootSessionId, projectId ?? '')).ref;
    // Item 42: a pane teammate has a bead of its own, so a note it captures never joins the lead's bead through the root
    // fallback; a subagent works on its parent's bead and keeps the fallback.
    const paneTeammate = actor !== rootSessionId && !actor.includes('/');
    const captureAnchorRef = async (): Promise<string | null> =>
      (await resolveAnchor(storage, actor, rootSessionId, projectId ?? '', { rootFallback: !paneTeammate })).ref;
    // Refresh session liveness: any RPC from a tracked session advances last_seen.
    // Cheap in-memory update — lets listActiveSessions() report recent activity.
    // `client_session_id` is the real client process id (params.session_id may be
    // the resolved ROOT session, which is not what /rpc/connect registered).
    const liveId = params?.client_session_id || params?.session_id;
    if (liveId) {
      const tracked = sessions.get(liveId);
      if (tracked) tracked.lastSeen = Date.now();
      else if (params?.client_session_id && typeof params.client_pid === 'number' && params.client_pid > 0 && isPidAlive(params.client_pid)) {
        // F6: an MCP client whose session this daemon does not track (the daemon restarted) registers from its next
        // call, as /rpc/connect does, so the idle timer stops; the pid reaper drops it when the process ends. A call
        // without a pid (CLI, hooks) registers nothing, so a finished command never keeps the daemon up.
        const now = Date.now();
        sessions.set(params.client_session_id, { connectedAt: now, lastSeen: now, pid: params.client_pid });
        resetIdleTimer();
        log(`Daemon: client registered from a call (total: ${activeClientCount()}, session: ${params.client_session_id})`);
      }
    }

    autoExporter.retryFailed(); // work that an error left queued is written by the next call, of any kind

    // Auto-import sync files before knowledge tool calls; a call that WRITES imports with no cooldown (R2)
    if (MUTATING_METHODS.has(method)) {
      await autoImportIfStale(true);
    } else if (method.startsWith('knowledge_')) {
      await autoImportIfStale();
    }

    // Short chunk ids (unique >= 8-hex-char prefix) → full id, before any handler sees them.
    params = await resolveChunkIdParams(storage, method, params);

    // The KG rules of a store, new version, promotion and validation: a refused call reaches no handler and saves nothing.
    const refusal = guardRefusal(method, params);
    if (refusal) throw new Error(refusal);

    const requestId = randomUUID();
    const onStep = eventBus.makeStepEmitter(requestId, method);
    const t0 = performance.now();

    try {
      let result: unknown;

      switch (method) {
        case 'knowledge_query': {
          onStep('start', `Query: "${(params.query || '').slice(0, 60)}"`);
          const qResult = await handleQuery(retriever, params.query, params.filters, onStep);
          onStep('complete', `${qResult.total} results`, { duration_ms: Math.round(performance.now() - t0), result_count: qResult.total });
          result = qResult;
          break;
        }
        case 'knowledge_store': {
          onStep('start', `Store: "${(params.metadata?.summary || '').slice(0, 50)}"`);
          const sResult = await handleStore(storage, embedder, linker, params.content, params.metadata, onStep, config.dedup.similarityThreshold, config.learning.hypothesisInitialConfidence, config.domains.aliases, config.domains.canonical, entityRegistry);
          scheduleCacheRegen();
          onStep('complete', `Stored ${sResult.id}`, { duration_ms: Math.round(performance.now() - t0), id: sResult.id, auto_links: sResult.auto_links.length });
          // Auto-export: queue chunk if not a duplicate
          if (!sResult.duplicate_of) {
            autoExporter.queueChunkExport(sResult.id);
          }
          // Auto-link to the session's current issue (closed loop). Skip for
          // issues themselves and duplicates. No-ops if no anchor is set.
          // Surface the outcome on `anchored_issue` so the caller can SEE whether
          // its capture joined the loop or landed as an orphan (the anchor was an
          // invisible precondition before — a fresh AI never knew it missed it).
          if (!sResult.duplicate_of && params.metadata?.category !== 'issue') {
            const anchor = await captureAnchorRef();
            const linkedIssueId = await autoLinkToIssue(storage, sResult.id, anchor);
            if (linkedIssueId) {
              autoExporter.queueEdgeRefresh();
              sResult.anchored_issue = anchor;
              const better = await betterBeadWarning(storage, embedder, params.content, sResult.id, anchor!, linksSettings(dirname(kgDir!)).meaning_floor);
              if (better) sResult.warnings.push(better);
            } else {
              sResult.anchored_issue = null;
              sResult.warnings.push(
                anchor
                  ? `current_issue "${anchor}" did not resolve to a known issue — this chunk is not linked to any issue (orphan). Re-check the ref via state_set_context{current_issue}.`
                  : NO_ANCHOR_WARNING
              );
            }
          }
          result = sResult;
          break;
        }
        case 'knowledge_link':
          result = await handleLink(storage, params.source_id, params.target_id, params.relation, params.reason);
          // Auto-export: manual edge created, refresh edge files
          autoExporter.queueEdgeRefresh();
          break;
        case 'knowledge_list':
          result = await handleList(storage, params.filters ?? {}, params.limit ?? 50, config.learning.decayRates);
          break;
        case 'knowledge_delete': {
          // Capture the chunk's attachment shas BEFORE delete so we can drop their
          // sync JSONs if the cascade GC removes them ([11]).
          const preDelete = await storage.getChunk(params.id);
          const preRefs = preDelete?.attachment_refs ?? [];
          const dResult = await handleDelete(storage, params.id, params.reason, syncDir);
          scheduleCacheRegen();
          // Auto-export: remove the sync file for the deleted chunk
          if (dResult.snapshot?.sync_id) {
            autoExporter.queueChunkRemoval(dResult.snapshot.sync_id);
          }
          // [11] cascade: for each sha that is now orphaned (0 refs), drop its byte JSON.
          if ((dResult.attachment_gc?.rows_deleted ?? 0) > 0) {
            const seen = new Set<string>();
            for (const ref of preRefs) {
              const i = ref.indexOf('|');
              const sha = i === -1 ? ref : ref.slice(0, i);
              if (!sha || seen.has(sha)) continue;
              seen.add(sha);
              if ((await storage.countAttachmentRefs(sha)) === 0) {
                autoExporter.queueAttachmentRemoval(sha);
              }
            }
          }
          result = dResult;
          break;
        }
        case 'knowledge_evolve': {
          onStep('start', `Evolve: ${(params.id || '').slice(0, 8)}...`);
          const eResult = await handleEvolve(storage, embedder, linker, params.id, params.new_content, params.new_metadata, params.reason, onStep, config.domains.aliases, entityRegistry);
          scheduleCacheRegen();
          onStep('complete', `Evolved to v${eResult.version}`, { duration_ms: Math.round(performance.now() - t0), version: eResult.version });
          // Auto-export: the evolved chunk (id stays the same, content changed)
          // + the archive chunk it created (own sync_id, synced layer) and its SUPERSEDES edge.
          queueEvolveExports(autoExporter, eResult);
          result = eResult;
          break;
        }
        case 'knowledge_validate': {
          const vResult = await handleValidate(storage, params.id, params.action, config.learning, params.evidence, params.context, { kind: params.evidence_kind, by: params.client_session_id });
          scheduleCacheRegen();
          // Auto-export: lifecycle may have changed (e.g., hypothesis -> validated)
          autoExporter.queueChunkExport(vResult.id);
          result = vResult;
          break;
        }
        case 'knowledge_promote': {
          const pResult = await handlePromote(storage, params.id, params.reason, params.new_category, params.new_importance);
          scheduleCacheRegen();
          // Auto-export: lifecycle changed (e.g., validated -> promoted)
          autoExporter.queueChunkExport(pResult.id);
          result = pResult;
          break;
        }
        case 'knowledge_briefing':
          result = await handleBriefing(
            storage,
            config.learning.decayRates,
            params.top_domains ?? config.briefing.topDomains,
            params.recent_days ?? config.briefing.recentDays,
            cacheManager,
          );
          break;
        case 'knowledge_export':
          result = await handleExport(
            storage,
            params.group_by ?? 'domain',
            params.min_lifecycle,
            params.format ?? 'markdown',
            params.include_content ?? true,
            config.learning.decayRates,
          );
          break;
        case 'knowledge_ingest': {
          onStep('start', `Ingest: ${(params.content || '').slice(0, 60)}`);
          const iResult = await handleIngest(
            storage,
            embedder,
            params.content,
            params.source,
            params.domain_hint,
            config.dedup.similarityThreshold,
          );
          onStep('complete', `${iResult.stats.total_segments} segments`, {
            duration_ms: Math.round(performance.now() - t0),
            total_segments: iResult.stats.total_segments,
            duplicates: iResult.stats.duplicates,
          });
          result = iResult;
          break;
        }
        // Life Knowledge tools (operational layer)
        case 'life_store': {
          onStep('start', `Life store: "${(params.metadata?.summary || '').slice(0, 50)}"`);
          const lsResult = await handleLifeStore(storage, embedder, linker, config, params.content, params.metadata, onStep);
          scheduleCacheRegen();
          onStep('complete', `Stored ${lsResult.id} (score ${lsResult.score})`, { duration_ms: Math.round(performance.now() - t0), id: lsResult.id });
          // W1 (workflow-tools spec 7, WT-10): a learning made while anchored joins the bead, like
          // decision_record. Life chunks are operational (never synced), so the edge stays local
          // and no edge refresh is queued.
          if (!lsResult.duplicate_of) {
            const lsAnchor = await captureAnchorRef();
            const lsLinkedIssueId = await autoLinkToIssue(storage, lsResult.id, lsAnchor);
            lsResult.anchored_issue = lsLinkedIssueId ? lsAnchor : null;
            if (!lsAnchor) lsResult.warnings.push(NO_ANCHOR_WARNING);
            else if (lsLinkedIssueId) {
              const better = await betterBeadWarning(storage, embedder, params.content, lsResult.id, lsAnchor, linksSettings(dirname(kgDir!)).meaning_floor);
              if (better) lsResult.warnings.push(better);
            }
          }
          result = lsResult;
          break;
        }
        case 'life_feedback': {
          result = await handleLifeFeedback(storage, params.id, params.outcome, params.context);
          scheduleCacheRegen();
          break;
        }
        case 'life_draft_skill': {
          result = await handleLifeDraftSkill(storage, config, params.domain, params.target_skill_path, params.force);
          scheduleCacheRegen();
          break;
        }

        // Decision record (durable, dedup-bypassed architectural/design decisions)
        case 'decision_record': {
          onStep('start', `Decision: "${(params.summary || '').slice(0, 50)}"`);
          // one wrapper for the record and the link: an error of either ends with the line of a bead file that is behind
          const { drResult, behind } = await writingBeads(async (store) => {
            const drResult = await recordDecisionWithWork(
              store, embedder, linker,
              { work: params.work, open_bead: params.open_bead },
              projectName,
              (workTags) => handleDecisionRecord(
                storage,
                embedder,
                linker,
                params.content,
                params.summary,
                params.domain,
                params.keywords,
                params.importance,
                params.supersedes_id,
                params.rationale,
                onStep,
                config.dedup.similarityThreshold,
                config.learning.hypothesisInitialConfidence,
                config.domains.aliases,
                config.domains.canonical,
                entityRegistry,
                workTags,
              ),
              { dedup: config.dedup.similarityThreshold, autoLinkCeil: config.search.similarityThreshold, meaningFloor: linksSettings(dirname(kgDir!)).meaning_floor },
            );
            const behind = await exportBeads(drResult.opened_bead ? [(await findByRef(store, drResult.opened_bead))!.id] : []);
            scheduleCacheRegen();
            onStep('complete', `Recorded ${drResult.id}`, { duration_ms: Math.round(performance.now() - t0), id: drResult.id, auto_links: drResult.auto_links.length });
            // Auto-export: decisions are durable knowledge and never deduped
            autoExporter.queueChunkExport(drResult.id);
            // Auto-link the decision to the session's current issue (closed loop).
            // Surface the outcome on `anchored_issue` (same rationale as knowledge_store).
            const drLink = await linkDecisionToBeads(
              store, embedder, { id: drResult.id, content: params.content }, [...(Array.isArray(params.work) ? params.work.map(String) : []), ...(drResult.opened_bead ? [drResult.opened_bead] : [])], await captureAnchorRef(),
              linksSettings(dirname(kgDir!)).meaning_floor, NO_ANCHOR_WARNING,
            );
            drResult.anchored_issue = drLink.anchored_issue;
            drResult.linked_issues = drLink.linked_issues;
            drResult.warnings.push(...drLink.warnings);
            // If a SUPERSEDES edge or an auto-link was created, refresh edge files too
            if (drResult.superseded_id || drLink.linked) {
              autoExporter.queueEdgeRefresh();
            }
            return { drResult, behind };
          });
          result = { ...drResult, ...behind };
          break;
        }

        // decision_set_work: replace the work tags of an existing decision in place (kg promises set).
        case 'decision_set_work': {
          const dsw = await handleDecisionSetWork(storage, { id: params.id, work: params.work });
          autoExporter.queueChunkExport(dsw.id);
          result = dsw;
          break;
        }

        // Goal — per-session anti-drift north star. Validate-and-echo only; the
        // authoritative per-session write is done by the `kg goal bind` hook
        // (which has the CC session_id). See tools/goal.ts.
        case 'goal_set': {
          result = handleGoalSet({
            goal: params.goal,
            done_criteria: params.done_criteria,
            non_goals: params.non_goals,
            rules: params.rules,
            issue_ref: params.issue_ref,
          });
          break;
        }
        // goal_clear (spec 5.6): validate-and-echo; the `kg goal bind` hook archives the goal.
        case 'goal_clear': {
          result = handleGoalClear({ reason: params.reason });
          break;
        }

        // kg beads — issue tracker (durable, synced, first-class graph nodes)
        case 'issue_create': {
          onStep('start', `Issue: "${(params.title || '').slice(0, 50)}"`);
          const icResult = await writingBeads((store) => handleIssueCreate(
            store, embedder, linker,
            {
              title: params.title,
              description: params.description,
              priority: params.priority,
              blocked_by: params.blocked_by,
              domain: params.domain,
              keywords: params.keywords,
              source: params.source,
              modules: params.modules,
            },
            projectName,
            onStep,
            config.dedup.similarityThreshold,
            config.search.similarityThreshold, // backward-scan auto-link ceiling
            linksSettings(dirname(kgDir!)).meaning_floor, // links 4.3: beads read alike come back as related_beads
          ));
          scheduleCacheRegen();
          onStep('complete', `Created ${icResult.issue_ref}`, { duration_ms: Math.round(performance.now() - t0), id: icResult.id, issue_ref: icResult.issue_ref });
          result = { ...icResult, ...await exportBeads([icResult.id]) }; // durable + synced
          break;
        }

        case 'issue_update': {
          const iuResult = await handleIssueUpdate(storage, {
            issue_ref: params.issue_ref,
            status: params.status,
            priority: params.priority,
            blocked_by: params.blocked_by,
            title: params.title,
            description: params.description,
            expected_version: params.expected_version,
            modules: params.modules, modules_reason: params.modules_reason,
            packet_lint_passed: params.packet_lint_passed === true, packet_id: params.packet_id, closed_by: params.closed_by, no_packet_reason: params.no_packet_reason, merged_change: params.merged_change,
            person_asked_at: params.person_asked_at, coverage_review: params.coverage_review, umbrella_children: Array.isArray(params.umbrella_children) ? params.umbrella_children : undefined,
          }, embedder);
          scheduleCacheRegen();
          // Re-export the changed issue chunk so status/priority/blocked_by sync.
          const updated = await (async () => {
            const { findByRef } = await import('./tools/issue.js');
            return findByRef(storage, params.issue_ref);
          })();
          result = { ...iuResult, ...await exportBeads(updated ? [updated.id] : []) };
          break;
        }

        // Step beads (KG decision 6c0e065f): the TODO of an Epic's packet, written by
        // `kg pr todo sync`. Daemon method only, never an MCP tool (an agent edits TODO.md instead).
        case 'issue_steps_sync': {
          const ssResult = await writingBeads((store) => handleIssueStepsSync(store, { epic_ref: params.epic_ref, packet_id: params.packet_id, steps: params.steps }));
          if (ssResult.changed_ids.length) scheduleCacheRegen();
          result = { ...ssResult, ...await exportBeads(ssResult.changed_ids) }; // the team's copy and its ready queue
          break;
        }

        case 'issue_close': {
          const closeResult = await handleIssueClose(storage, {
            issue_ref: params.issue_ref,
            expected_version: params.expected_version,
            packet_lint_passed: params.packet_lint_passed === true, packet_id: params.packet_id, closed_by: params.closed_by, no_packet_reason: params.no_packet_reason, merged_change: params.merged_change,
            person_asked_at: params.person_asked_at, coverage_review: params.coverage_review, umbrella_children: Array.isArray(params.umbrella_children) ? params.umbrella_children : undefined,
          });
          scheduleCacheRegen();
          // Re-export the closed issue so its status syncs to the team.
          const closed = await (async () => {
            const { findByRef } = await import('./tools/issue.js');
            return findByRef(storage, params.issue_ref);
          })();
          const behind = await exportBeads(closed ? [closed.id] : []);
          // Clear the session anchor if it pointed at the issue we just closed, so
          // later captures don't silently attach to a finished issue (blind-spot #6).
          // An empty current_issue marker clears the anchor (state-context.ts:59-60).
          let anchorCleared = false;
          if (!closeResult.already_closed) {
            const cur = await resolveAnchor(storage, actor, rootSessionId, projectId ?? '');
            if (cur.ref === params.issue_ref) {
              await handleStateSetContext(
                storage, cur.owner, projectId ?? '',
                `Closed ${params.issue_ref}`, undefined, undefined,
                'Anchor cleared on issue close.',
                '', // empty current_issue → clears the anchor
                rootSessionId,
              );
              invalidateProjection(projectId ?? '');
              anchorCleared = true;
            }
          }
          // W1 (workflow-tools spec 5.3, 7): `anchor_cleared` tells the kg goal on-close hook the
          // anchor went with the bead; `next_step` names each linked rule/fact/workflow (domain
          // knowledge, not life chunks) with its ready confirm call.
          let closeNextStep: string | undefined;
          if (closed && !closeResult.already_closed) {
            const held = (await storage.getRelatedChunks(closed.id, 1)).filter((n) =>
              n.id !== closed.id && n.layer !== 'operational' && n.lifecycle !== 'refuted' && ['rule', 'fact', 'workflow'].includes(n.category));
            if (held.length > 0) {
              const ref = params.issue_ref;
              closeNextStep =
                `Closed ${ref}. Confirm each linked rule that held in this work (skip any that did not):\n` +
                held.slice(0, 10).map((c) => `knowledge_validate {id: "${c.id}", action: "confirm", evidence: "held in ${ref}"} -- ${c.summary}${doubtSuffix(doubtLine(c))}`).join('\n') +
                (held.length > 10 ? `\n(+${held.length - 10} more: issue_show ${ref})` : '');
            }
          }
          // Epic knowle-ig3nuc4: what the work left in the KG. Information only: a failure here never fails the close.
          let capture: { capture: CaptureCount; capture_line: string } | undefined;
          if (closed && !closeResult.already_closed) {
            try {
              const n = await closeCapture(storage, closed);
              capture = { capture: n, capture_line: captureLine(params.issue_ref, n) };
            } catch (e) {
              log('close capture count failed:', e instanceof Error ? e.message : String(e));
            }
          }
          result = { ...closeResult, anchor_cleared: anchorCleared, ...(closeNextStep ? { next_step: closeNextStep } : {}), ...(capture ?? {}), ...behind };
          break;
        }

        case 'issue_list': {
          result = await handleIssueList(storage, {
            status: params.status,
            priority: params.priority,
            include_closed: params.include_closed,
            include_steps: params.include_steps,
            module: params.module,
          });
          break;
        }

        case 'issue_show': {
          if (params.text_only === true) { // the change flow's bead read (src/pr/bead.ts); a daemon that does not know the field answers in full
            result = await handleIssueText(storage, { issue_ref: params.issue_ref });
            break;
          }
          const shown = await handleIssueShow(storage, { issue_ref: params.issue_ref });
          const rel = await showRelated(storage, embedder, params.issue_ref, { kgDir: kgDir!, root: dirname(kgDir!), settings: linksSettings(dirname(kgDir!)) });
          result = { ...shown, related: rel.links, ...(rel.missing.length ? { related_missing: rel.missing } : {}) };
          break;
        }

        // hook-speed R-6: the edit hook's one request for its top beads (a daemon request, not an MCP tool).
        case 'issue_briefs': {
          result = await handleIssueBriefs(storage, { issue_refs: Array.isArray(params.issue_refs) ? params.issue_refs : [] });
          break;
        }

        case 'issue_link': {
          result = await handleIssueLink(storage, {
            issue_ref: params.issue_ref,
            chunk_id: params.chunk_id,
            relation: params.relation,
          });
          autoExporter.queueEdgeRefresh();
          break;
        }

        // Links L2 (spec 6.2, 7.3): a link between two beads. The MCP client sets `by` to agent:<session>
        // (a proposal); `kg links confirm` sends a person's name from a terminal.
        case 'issue_relate': {
          const irResult = await handleIssueRelate(storage, {
            issue_ref: params.issue_ref,
            other_ref: params.other_ref,
            relation: params.relation,
            note: params.note,
            by: params.by,
          });
          scheduleCacheRegen();
          result = { ...irResult, ...await exportBeads([irResult.id]) }; // the storing bead's sync file carries the link
          break;
        }

        // Links L2 (spec 7.3): the stored and meaning parts of a lookup, plus the session's anchor (the
        // branch's bead when no packet names one, 4.1 route 3). Git runs in the caller, never here.
        case 'issue_related': {
          const base = await handleIssueRelatedBase(storage, embedder, {
            issue_ref: params.issue_ref || undefined,
            chunk_id: params.chunk_id || undefined,
            text: params.text || undefined,
            with_meaning: params.with_meaning,
            meaning_floor: linksSettings(dirname(kgDir!)).meaning_floor,
            hub_chunk_beads: linksSettings(dirname(kgDir!)).hub_chunk_beads,
            knowledge_floor: linksSettings(dirname(kgDir!)).knowledge_floor,
          });
          const current_issue = rootSessionId ? await anchorRef() : null;
          result = { ...base, current_issue };
          break;
        }

        case 'issue_orphans': {
          result = await handleIssueOrphans(storage, {
            categories: params.categories,
            limit: params.limit,
            since: params.since,
          });
          break;
        }

        case 'issue_ready': {
          result = await handleIssueReady(storage, { priority: params.priority, include_steps: params.include_steps });
          break;
        }

        case 'issue_stale': {
          result = await handleIssueStale(storage, { days: params.days });
          break;
        }

        // Attachment tools — content-addressed image evidence attached to any chunk/issue.
        // Bytes live under .knowledge-graph/attachments/; linkage rides the chunk's
        // attachment_refs (synced via the chunk sync file, wired in P3). Never embedded.
        case 'attachment_add': {
          const aaResult = await handleAttachmentAdd(storage, kgDir ?? '', {
            source: params.source,
            attach_to: params.attach_to,
            chunk_id: params.chunk_id,
            issue_ref: params.issue_ref,
            caption: params.caption,
            cap: params.cap,
          });
          scheduleCacheRegen();
          // Re-export the chunk so its updated attachment_refs (the linkage) syncs,
          // and publish the attachment's byte-metadata JSON so teammates rebuild the row.
          if (aaResult.chunk_id) autoExporter.queueChunkExport(aaResult.chunk_id);
          if (aaResult.sha256) autoExporter.queueAttachmentExport(aaResult.sha256);
          result = aaResult;
          break;
        }

        case 'attachment_list': {
          result = await handleAttachmentList(storage, kgDir ?? '', {
            chunk_id: params.chunk_id,
            issue_ref: params.issue_ref,
            attach_to: params.attach_to,
          });
          break;
        }

        case 'attachment_remove': {
          const arResult = await handleAttachmentRemove(storage, kgDir ?? '', {
            sha256: params.sha256,
            attach_to: params.attach_to,
            chunk_id: params.chunk_id,
            issue_ref: params.issue_ref,
          });
          scheduleCacheRegen();
          if (arResult.chunk_id) autoExporter.queueChunkExport(arResult.chunk_id);
          // If the last ref was GC'd, drop the byte-metadata JSON too; otherwise the
          // row survives and its JSON stays valid.
          if (arResult.row_deleted) autoExporter.queueAttachmentRemoval(arResult.sha256);
          result = arResult;
          break;
        }

        case 'attachment_gc': {
          const agResult = await handleAttachmentGc(storage, kgDir ?? '', { evict: params.evict });
          // On evict, drop the byte-metadata JSON for every orphan row we removed.
          if (params.evict) {
            for (const sha of agResult.orphan_rows) autoExporter.queueAttachmentRemoval(sha);
          }
          result = agResult;
          break;
        }

        // Session state tools (active_context — append-only working focus)
        case 'state_set_context': {
          const setSessionId = actor;
          result = await handleStateSetContext(
            storage,
            setSessionId,
            projectId ?? '',
            params.focus,
            params.next_step,
            params.refs,
            params.note,
            params.current_issue,
            rootSessionId,
          );
          invalidateProjection(projectId ?? '');
          // Opportunistic compaction: keep the append-only active_context stream
          // bounded without a separate cron. Only fires when this session is FAR
          // over the keepRecent window (> 2x), so it is rare and cheap. Runs
          // synchronously under the RPC mutex; guards live inside handleStateCompact
          // (pinned/plan/task-immune, newest-keepRecent-anchored).
          try {
            const activeContextRows = await storage.listSessionState({
              project_id: projectId ?? '',
              artifact_type: 'active_context',
              active: true,
              ...(setSessionId ? { session_id: setSessionId } : {}),
            });
            if (activeContextRows.length > STATE_COMPACT_KEEP_RECENT * 2) {
              const compacted = await handleStateCompact(storage, projectId ?? '', {
                keepRecent: STATE_COMPACT_KEEP_RECENT,
                ...(setSessionId ? { sessionId: setSessionId } : {}),
              });
              if (compacted.compacted_count > 0) invalidateProjection(projectId ?? '');
            }
          } catch (compactErr) {
            // Compaction is best-effort — never fail the write it piggybacks on.
            log('state_set_context: opportunistic compaction failed:', compactErr);
          }
          break;
        }
        case 'state_get_context': {
          result = await handleStateGetContext(
            storage,
            params.session_id ?? '',
            projectId ?? '',
            params.session_id,
            params.limit ?? 10,
            params.since,
            // root fallback only when the caller reads its own actor trail, never for a foreign session
            params.session_id === actor ? rootSessionId : undefined,
          );
          break;
        }

        // Plan snapshot tools (immutable, versioned plan clones)
        case 'state_save_plan': {
          result = await handleStateSavePlan(
            storage,
            kgDir ?? '',
            params.session_id ?? '',
            projectId ?? '',
            params.source_path,
            params.title,
            params.ts,
          );
          invalidateProjection(projectId ?? '');
          break;
        }
        case 'state_get_plan': {
          result = await handleStateGetPlan(
            storage,
            projectId ?? '',
            params.session_id ?? '',
            params.title,
            params.version,
            params.session_id,
          );
          break;
        }

        // Task ledger tools (progress tracking — status + blocked_by)
        case 'state_task_upsert': {
          result = await handleStateTaskUpsert(
            storage,
            params.session_id ?? '',
            projectId ?? '',
            params.title,
            params.status,
            params.task_id,
            params.blocked_by,
            params.note,
            params.expected_version,
          );
          invalidateProjection(projectId ?? '');
          break;
        }
        case 'state_task_list': {
          result = await handleStateTaskList(
            storage,
            projectId ?? '',
            params.session_id,
            params.status,
          );
          break;
        }

        // Resume + checkpoint tools (fold current state into a resume packet)
        case 'state_checkpoint': {
          result = await handleStateCheckpoint(
            storage,
            rootSessionId,
            projectId ?? '',
            actor, // context rows per actor; tasks and plans stay root-keyed
          );
          break;
        }
        case 'state_resume': {
          // Project-scoped: does NOT require session_id (works on a fresh session).
          result = await handleStateResume(
            storage,
            projectId ?? '',
            params.since_days,
          );
          break;
        }

        // Session registry lifecycle — who is live right now (in-memory, not stored)
        case 'state_sessions': {
          result = { sessions: listActiveSessions() };
          break;
        }

        // Cross-session projection — merged focus/task board across all sessions
        case 'state_projection': {
          result = await handleStateProjection(
            storage,
            params.project_id || projectId || '',
          );
          break;
        }

        // Anti-orphaning GC — surface / evict forgotten tasks & intentions
        // Anti-orphaning — READ-ONLY surface of forgotten intentions.
        case 'state_prune': {
          result = await handleStatePrune(
            storage,
            params.project_id || projectId || '',
            params.older_than_days,
          );
          break;
        }

        // Anti-orphaning — DESTRUCTIVE soft-evict of orphans.
        case 'state_evict_orphans': {
          const evictProjectId = params.project_id || projectId || '';
          result = await handleStateEvictOrphans(
            storage,
            evictProjectId,
            params.older_than_days,
          );
          if ((result as { evicted_count: number }).evicted_count > 0) {
            invalidateProjection(evictProjectId);
          }
          break;
        }

        // Auto-compaction — fold old active-context events into a summary snapshot
        case 'state_compact': {
          const compactProjectId = params.project_id || projectId || '';
          result = await handleStateCompact(storage, compactProjectId, {
            keepRecent: params.keep_recent ?? STATE_COMPACT_KEEP_RECENT,
          });
          if ((result as { compacted_count: number }).compacted_count > 0) {
            invalidateProjection(compactProjectId);
          }
          break;
        }

        // Sync operations (CLI-driven)
        case 'sync_export': {
          const isDryRun = params.dry_run === true;
          if (isDryRun) {
            // Dry run: count what would be exported without writing files
            const allChunks = await storage.listChunks({}, ALL_ITEMS);
            const excludedLayers = ['operational', 'entity-index'];
            const syncableChunks = allChunks.filter(c =>
              !excludedLayers.includes(c.layer ?? '') && !!c.sync_id
            );
            const allEdges = await storage.getAllEdges();
            let manualEdgeCount = 0;
            for (const edge of allEdges) {
              if (edge.auto_created !== true && (edge.auto_created as unknown) !== 'true') {
                manualEdgeCount++;
              }
            }
            result = { chunks: syncableChunks.length, edges: manualEdgeCount, dry_run: true };
          } else {
            // Import what was pulled first, so a teammate's unimported edit is never overwritten (R2).
            await importPulled(autoExporter, syncDir, storage, embedder, linker, config, { writeGuard });
            const counts = await exportAll(storage, syncDir, { guard: writeGuard });
            if (counts.refused) throw new Error(counts.refused);
            result = { chunks: counts.chunks, edges: counts.edges, dry_run: false, git_conflict: counts.git_conflict };
          }
          break;
        }
        case 'sync_import': {
          const importResult = await importAllFlushed(autoExporter, syncDir, storage, embedder, linker, config, { writeGuard });
          deferredRetry.noteImport(importResult);
          result = importResult;
          break;
        }
        case 'sync_resolve': {
          const { sync_id: resolveSyncId, action: resolveAction } = params as { sync_id: string; action: string };
          if (!resolveSyncId || !resolveAction) {
            throw new Error('sync_resolve requires sync_id and action parameters');
          }
          if (resolveAction !== 'keep-local' && resolveAction !== 'accept-remote') {
            throw new Error('action must be "keep-local" or "accept-remote"');
          }

          result = await resolveConflict(syncDir, storage, embedder, linker, resolveSyncId, resolveAction as 'keep-local' | 'accept-remote', { writeGuard });
          break;
        }

        default:
          throw new Error(`Unknown method: ${method}`);
      }

      const ms = Math.round(performance.now() - t0);
      fileLogger.info('rpc', `${method} OK (${ms}ms)`);
      return result;
    } catch (e) {
      const ms = Math.round(performance.now() - t0);
      fileLogger.error('rpc', `${method} FAIL (${ms}ms): ${e instanceof Error ? e.message : String(e)}`, {
        stack: e instanceof Error ? e.stack : undefined,
      });
      throw e;
    }
  }

  // ============================================================
  // HTTP server
  // ============================================================

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const path = url.pathname;

    if (!applyLocalhostCors(req, res)) {
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      if (path === '/rpc' && req.method === 'POST') {
        // JSON-RPC dispatch
        const body = await readRequestBody(req);
        const rpcReq = parseRpcRequest(body);
        callsInFlight++;
        try {
          try {
            // shuttingDown is checked both before queueing and again once the mutex is
            // ours: an RPC queued behind the in-flight one when shutdown starts must fail
            // fast (the client treats this message as transport-level and revives)
            // instead of reaching storage after close() and failing "Storage is closing".
            if (shuttingDown) throw new Error(DAEMON_SHUTTING_DOWN_MESSAGE);
            // A long startup import ("importing N of M"): answer at once, never run the call (it would wait minutes in the queue).
            const early = startupAnswer(startupProgress, Date.now());
            if (early !== null) { sendJson(res, formatError(rpcReq.id, IMPORTING_ERROR_CODE, early)); return; }
            let skipped = false;
            let started = false;
            const job = rpcMutex.runExclusive(() => {
              if (skipped) return Promise.resolve(undefined);   // answered with the line while it waited: never run
              started = true;
              if (shuttingDown) throw new Error(DAEMON_SHUTTING_DOWN_MESSAGE);
              return dispatchRpc(rpcReq.method, rpcReq.params);
            });
            job.catch(() => undefined);   // a rejection after the line won the race below is the call that never ran
            // A call that arrived before the count was known queues, and answers with the line when the count says "long".
            const lateAnswer = await Promise.race([job.then(() => null), importKnown.then(() => startupAnswer(startupProgress, Date.now()))]);
            if (lateAnswer !== null && !started) {
              skipped = true;
              sendJson(res, formatError(rpcReq.id, IMPORTING_ERROR_CODE, lateAnswer));
              return;
            }
            sendJson(res, formatResult(rpcReq.id, await job));
          } catch (e) {
            sendJson(res, formatError(rpcReq.id, -32603, e instanceof Error ? e.message : String(e)));
          }
        } finally {
          callsInFlight--;
          if (activeClientCount() <= 0 && !shuttingDown) startIdleTimer();
        }
      } else if (path === '/rpc/connect' && req.method === 'POST') {
        const { sessionId, pid } = await readConnectBody(req);
        if (sessionId) {
          // Keyed by session id, so a re-connect after a self-heal revive overwrites
          // the same entry (never double-counts). Keep the original connectedAt.
          const now = Date.now();
          const prev = sessions.get(sessionId);
          sessions.set(sessionId, { connectedAt: prev?.connectedAt ?? now, lastSeen: now, pid: pid ?? prev?.pid });
        } else {
          // Backward-compat: older client with no session_id
          anonymousCount++;
        }
        resetIdleTimer();
        log(`Daemon: client connected (total: ${activeClientCount()}${sessionId ? `, session: ${sessionId}` : ''})`);
        sendJson(res, { ok: true, clients: activeClientCount() });
      } else if (path === '/rpc/disconnect' && req.method === 'POST') {
        const { sessionId } = await readConnectBody(req);
        if (sessionId && sessions.has(sessionId)) {
          sessions.delete(sessionId);
        } else {
          anonymousCount = Math.max(0, anonymousCount - 1);
        }
        log(`Daemon: client disconnected (total: ${activeClientCount()}${sessionId ? `, session: ${sessionId}` : ''})`);
        if (activeClientCount() <= 0) startIdleTimer();
        sendJson(res, { ok: true, clients: activeClientCount() });
      } else if (path === '/rpc/shutdown' && req.method === 'POST') {
        // The body is optional JSON. Other live sessions share this daemon, so a plain
        // request is refused while any client is registered; `force: true` (kg stop) wins.
        let force = false;
        try {
          const raw = await readRequestBody(req);
          force = raw.trim() ? JSON.parse(raw)?.force === true : false;
        } catch (e) {
          if (isHttpRequestError(e)) throw e;
          // unparseable body = no force
        }
        const remaining = activeClientCount();
        if (remaining > 0 && !force) {
          log(`Daemon: shutdown refused, ${remaining} client(s) still registered (send force: true to override)`);
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            ok: false,
            error: `Shutdown refused: ${remaining} client(s) still connected. Send {"force": true} to stop anyway.`,
            clients: remaining,
          }));
          return;
        }
        log('Daemon: shutdown requested via /rpc/shutdown');
        sendJson(res, { ok: true });
        // Flush the response before shutting down
        setTimeout(() => shutdown(), 100);
      } else if (path === '/health') {
        // 'shutting_down' (not 'ok') so ensureDaemon() and the CLI hooks never adopt a
        // daemon that is about to exit; ensureDaemon waits for it to go away instead.
        sendJson(res, {
          status: shuttingDown ? 'shutting_down' : 'ok',
          project_id: projectId,
          clients: activeClientCount(),
          sessions: listActiveSessions(),
          uptime_ms: Date.now() - startTime,
          rpc_queue_depth: rpcMutex.pending,
          rpc_locked: rpcMutex.isLocked,
          startup_import: startupImportState,
        });
      } else {
        // Delegate to dashboard for /api/*, /, /index.html
        dashboard.handleRequest(req, res);
      }
    } catch (e) {
      log('Daemon: request error:', path, e);
      if (isHttpRequestError(e)) {
        res.writeHead(e.statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
        return;
      }
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: String(e) }));
    }
  });

  // A port another program holds ends the start with its reason.
  server.once('error', (e) => {
    logError('Daemon: cannot listen:', e);
    void endFailedStart(e, 1);
  });

  // Listen on configured port or auto-assign
  const portRangeStart = parseInt(process.env.KG_PORT_RANGE_START || '0', 10);
  server.listen(portRangeStart, '127.0.0.1', () => {
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : portRangeStart;
    // the number file first: every program that waits for a start waits for the address file, and may then read the number
    try {
      writeFileWhole(pidFile, String(process.pid));
      writeFileWhole(portFile, String(actualPort));
    } catch (e) {
      logError('Daemon: cannot write its number or address file:', e);
      void endFailedStart(e, 1);
      return;
    }
    log(`Daemon: listening on http://127.0.0.1:${actualPort} (project: ${projectId})`);
  });

  // Startup delta import, AFTER listen. It runs under the RPC mutex: KuzuDB's binding
  // cannot overlap queries on one Connection, so letting RPCs proceed concurrently
  // would race the import. RPCs that arrive meanwhile queue FIFO behind it and just
  // take longer — the daemon is reachable, so no client hits the 15s startup timeout.
  // runExclusive() is called synchronously here, before any request can be handled,
  // so the import is guaranteed to be first in the queue.
  void rpcMutex.runExclusive(async () => {
    startupImportState = 'running';
    try {
      // Test hook only: stretch the import window so tests can observe it deterministically.
      if (STARTUP_IMPORT_TEST_DELAY_MS > 0) await new Promise((r) => setTimeout(r, STARTUP_IMPORT_TEST_DELAY_MS));
      await runStartupDeltaImport();
      await retryDeferredIfDue('startup');
    } finally {
      startupProgress = null;
      settleImportKnown();
      startupImportState = 'done';
      if (activeClientCount() <= 0) startIdleTimer();
      // The first knowledge_* RPC would otherwise re-scan ~3000 files right away.
      lastSyncCheckMs = Date.now();
    }
  });

  // ============================================================
  // Graceful shutdown
  // ============================================================

  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(reapInterval);
    fileLogger.info('daemon', `Shutting down — uptime=${Math.round((Date.now() - startTime) / 1000)}s, clients=${activeClientCount()}`);
    log('Daemon: shutting down...');
    // Drain the in-flight RPC FIRST, then flush pending sync exports, then destroy the
    // exporter: a write handler finishing after destroy() would queue into the void and
    // the next import would delete that chunk. Queued RPCs see shuttingDown and fail fast,
    // so this waits for at most one handler; bounded in case it hangs.
    await drainAndFlush(autoExporter, (fn) => rpcMutex.runExclusive(fn), SHUTDOWN_DRAIN_TIMEOUT_MS);
    try {
      await dashboard.close();
      await storage.close();
      server.close();
    } catch (e) {
      log('Daemon: shutdown error:', e);
    }
    // Clean up port + pid files
    try { if (existsSync(portFile)) unlinkSync(portFile); } catch { /* ignore */ }
    try { if (existsSync(pidFile)) unlinkSync(pidFile); } catch { /* ignore */ }
    process.exit(0);
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// ============================================================
// Helpers
// ============================================================

function sendJson(res: ServerResponse, data: unknown): void {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

/**
 * Read session_id (+ optional client pid) from a connect/disconnect POST body.
 * sessionId is a non-empty string, or null if the body is missing, empty,
 * unparseable, or has no valid session_id (older clients). pid is set only when
 * it is a positive integer.
 */
async function readConnectBody(req: IncomingMessage): Promise<{ sessionId: string | null; pid?: number }> {
  try {
    const body = await readRequestBody(req);
    if (!body) return { sessionId: null };
    const parsed = JSON.parse(body) as { session_id?: unknown; pid?: unknown };
    const sessionId = typeof parsed?.session_id === 'string' && parsed.session_id.length > 0 ? parsed.session_id : null;
    const pid = typeof parsed?.pid === 'number' && Number.isInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : undefined;
    return { sessionId, pid };
  } catch {
    return { sessionId: null };
  }
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM = exists but owned by someone else: still alive.
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// checkForNewerSyncFiles moved to ./sync/sync-gate.js (imported above) so it is unit-testable
// without importing daemon.ts (which self-starts daemonMain on import). [18] attachment scan lives there.

// ============================================================
// Run
// ============================================================

daemonMain().catch((e) => {
  log('Daemon: fatal error:', e);
  void endFailedStart(e, 1);
});
