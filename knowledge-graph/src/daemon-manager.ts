import { fork, spawnSync } from 'child_process';
import { join, dirname } from 'path';
import { existsSync, readFileSync, statSync, unlinkSync } from 'fs';
import { fileURLToPath } from 'url';
import { ProjectInfo } from './project.js';
import { KnowledgeConfig, CONFIG_PATH } from './config.js';
import { log, DAEMON_STARTUP_TIMEOUT_MESSAGE, LOCK_LOST_EXIT } from './types.js';
import { compactMarkLine, CompactionRunningError, repairAwareTimeout } from './storage/compact.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// The daemon writes daemon.port from its listen() callback. Its startup sync import
// runs after listen, so this only has to cover DB open + migrations.
const STARTUP_TIMEOUT_MS = 15_000;
// Max wait for a daemon that reported status 'shutting_down' to release the DB lock.
const SHUTDOWN_WAIT_MS = 15_000;

/**
 * Ensure a daemon is running for the given project.
 * Returns the daemon's base URL (e.g., "http://127.0.0.1:54321").
 * If port is specified, override the configured port range start.
 */
export async function ensureDaemon(
  project: ProjectInfo,
  config: KnowledgeConfig,
  port?: number,
): Promise<string> {
  // 0. A `kg compact` rebuild holds the database file: adopt or start no daemon until it ends (item 56).
  const compacting = compactMarkLine(project.kgDir);
  if (compacting) throw new CompactionRunningError(compacting);

  // 1. Check for existing daemon via port file
  if (existsSync(project.daemonPortFile)) {
    const port = readIntFile(project.daemonPortFile);
    const seenPid = readIntFile(project.daemonPidFile);
    if (port > 0) {
      const url = `http://127.0.0.1:${port}`;
      try {
        const res = await fetch(`${url}/health`, { signal: repairAwareTimeout(project.dbPath, 3000) });
        const health = await res.json() as { status: string; project_id: string };
        if (health.status === 'ok' && health.project_id === project.projectId) {
          log(`Connected to existing daemon on port ${port}`);
          return url;
        }
        if (health.status === 'shutting_down' && health.project_id === project.projectId) {
          // Adopting it would hand back a URL that dies in a moment; spawning now would
          // fail on the DB lock it still holds (and resolve on its stale daemon.port).
          // Wait for it to exit, then fall through to spawn a fresh one.
          log(`Daemon on port ${port} is shutting down — waiting for it to exit`);
          await waitForDaemonExit(project);
        }
      } catch {
        // Daemon is dead or wrong project, clean up
        // The check took time: a daemon another program started meanwhile may have written its own files.
        if (readIntFile(project.daemonPortFile) === port && readIntFile(project.daemonPidFile) === seenPid) {
          log('Stale daemon files found, cleaning up');
          cleanupDaemonFiles(project);
        }
      }
    }
  }

  // 2. Check PID file for zombie process
  const pid = readIntFile(project.daemonPidFile);
  if (pid > 0 && !isProcessAlive(pid)) {
    cleanupDaemonFiles(project);
  }

  // 3. Spawn new daemon
  return spawnDaemon(project, config, port);
}

/** The address of a healthy daemon of this project, null while there is none. */
async function healthyDaemonUrl(project: ProjectInfo): Promise<string | null> {
  const port = readIntFile(project.daemonPortFile);
  if (port <= 0) return null;
  const url = `http://127.0.0.1:${port}`;
  try {
    const health = await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) })).json() as { status: string; project_id: string };
    return health.status === 'ok' && health.project_id === project.projectId ? url : null;
  } catch {
    return null;
  }
}

function spawnDaemon(project: ProjectInfo, config: KnowledgeConfig, port?: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const daemonScript = join(__dirname, 'daemon.js');

    // Override DB path to project-local
    const daemonConfig: KnowledgeConfig = {
      ...config,
      db: { path: project.dbPath },
    };

    // Determine port to use: explicit port > project config > default
    const portToUse = port ?? project.config.daemon.port_range_start;

    const child = fork(daemonScript, [], {
      detached: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        KG_DAEMON_CONFIG: JSON.stringify(daemonConfig),
        KG_PROJECT_DIR: project.kgDir,
        KG_PROJECT_ID: project.projectId,
        KG_IDLE_TIMEOUT_MS: String(project.config.daemon.idle_timeout_ms),
        KG_PORT_RANGE_START: String(portToUse),
        KG_CONFIG_PATH: CONFIG_PATH,
      },
    });

    child.unref();

    // Poll for daemon.port file; the start may run into a repair of the database, which does not use up the limit
    const timeout = repairAwareTimeout(project.dbPath, STARTUP_TIMEOUT_MS);
    timeout.addEventListener('abort', () => {
      clearInterval(interval);
      const logFile = join(project.kgDir, 'logs', 'daemon.log');
      const hint = existsSync(logFile) ? '\nCheck logs: kg logs' : '';
      reject(new Error(`${DAEMON_STARTUP_TIMEOUT_MESSAGE} after ${STARTUP_TIMEOUT_MS / 1000}s${hint}`));
    });

    // A daemon that dies before it writes daemon.port (a data folder it cannot create) says so at once, not after the timeout.
    // One that only lost the database lock is no error: another daemon of this project is starting, and it is waited for.
    let reason = '';
    child.on('message', (msg) => { reason = (msg as { startError?: string }).startError ?? reason; });
    // 'close', not 'exit': it comes after the channel is read to its end.
    child.once('close', (code, signal) => {
      clearInterval(interval);
      if (code === LOCK_LOST_EXIT) {
        if (timeout.aborted) return;
        interval = setInterval(async () => {
          const url = await healthyDaemonUrl(project);
          if (!url) return;
          clearInterval(interval);
          resolve(url);
        }, 200);
        return;
      }
      const logFile = join(project.kgDir, 'logs', 'daemon.log');
      reject(new Error(`the daemon exited (${signal ?? `code ${code}`}) before it was ready${reason ? `: ${reason}` : ''}${existsSync(logFile) ? '\nCheck logs: kg logs' : ''}`));
    });

    let interval = setInterval(() => {
      if (existsSync(project.daemonPortFile)) {
        clearInterval(interval);
        const port = parseInt(readFileSync(project.daemonPortFile, 'utf-8').trim(), 10);
        log(`Daemon spawned on port ${port}`);
        // fork() opens an IPC channel that child.unref() leaves ref'd: without this a short command (kg list) that
        // started the daemon would not exit until the daemon idled out. Nothing sends on that channel.
        if (child.connected) child.disconnect();
        child.removeAllListeners('close');
        resolve(`http://127.0.0.1:${port}`);
      }
    }, 100);
  });
}

/**
 * Poll until the daemon's pid is gone (it removes its own port/pid files on exit),
 * bounded by SHUTDOWN_WAIT_MS. Leftover files of a dead pid are cleaned so the
 * subsequent spawn cannot resolve on a stale daemon.port.
 */
async function waitForDaemonExit(project: ProjectInfo): Promise<void> {
  const deadline = Date.now() + SHUTDOWN_WAIT_MS;
  while (Date.now() < deadline) {
    const pid = readIntFile(project.daemonPidFile);
    if (!(pid > 0) || !isProcessAlive(pid)) {
      cleanupDaemonFiles(project);
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  log('Daemon still shutting down after wait; attempting spawn anyway');
}

/** `ps -o lstart=,command=` with LC_ALL=C: "Wed Dec 30 12:38:46 2026 <command>". */
const PS_LINE = /^\s*(\w{3} +\w{3} +\d+ +\d\d:\d\d:\d\d +\d{4}) +(.*?)\s*$/;

/** A process of another user answers EPERM: it is there. */
function processExists(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

/**
 * Whose process the number in daemon.pid is (knowle-qmww4fj): the computer gives the number of an ended daemon to a later
 * program. `ours` is a `daemon.js` that was started before the number file was written.
 */
export function pidFileOwner(project: Pick<ProjectInfo, 'daemonPidFile'>): { pid: number; whose: 'none' | 'ours' | 'other' | 'unknown' } {
  const pid = readIntFile(project.daemonPidFile);
  if (!(pid > 0) || !processExists(pid)) return { pid, whose: 'none' };
  // one form of the time on each machine, and a long command is not cut
  const ps = spawnSync('ps', ['-ww', '-o', 'lstart=,command=', '-p', String(pid)], { encoding: 'utf-8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });
  const line = PS_LINE.exec(ps.stdout ?? '');
  const started = line ? Date.parse(`${line[1]} UTC`) : NaN;
  // no readable time: the process may have ended since the look above
  if (!line || Number.isNaN(started)) return { pid, whose: processExists(pid) ? 'unknown' : 'none' };
  let written: number;
  try { written = statSync(project.daemonPidFile).mtimeMs; } catch { return { pid, whose: 'none' }; } // the daemon removed it: it ends
  return { pid, whose: line[2].endsWith('daemon.js') && started <= written ? 'ours' : 'other' };
}

/** daemon.port/daemon.pid as a number, 0 when absent/unreadable (an exiting daemon deletes them). */
function readIntFile(path: string): number {
  try {
    return parseInt(readFileSync(path, 'utf-8').trim(), 10) || 0;
  } catch {
    return 0;
  }
}

function cleanupDaemonFiles(project: ProjectInfo): void {
  try { if (existsSync(project.daemonPortFile)) unlinkSync(project.daemonPortFile); } catch { /* ignore */ }
  try { if (existsSync(project.daemonPidFile)) unlinkSync(project.daemonPidFile); } catch { /* ignore */ }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
