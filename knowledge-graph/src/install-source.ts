/**
 * Where the installed kg came from (release channel). install.sh writes `.install-source.json` in the package folder
 * ($KG_HOME/src); `kg doctor` reads it, prints an `Installed from:` line and, for an install that follows a branch,
 * asks the repository where that branch points now. Pure helpers plus one git call; nothing here throws.
 */
import { spawn } from 'child_process';
import { gitBin } from './git-bin.js';
import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

export type InstallSource =
  | { form: 'remote'; repo: string; ref: string; kind: 'branch' | 'tag' | 'commit'; commit: string; installed_at?: string }
  | { form: 'local'; folder: string; commit: string; dirty: boolean; installed_at?: string };

export interface InstallLine { name: string; status: 'ok' | 'warn'; detail: string }

/**
 * The record beside the running package (dist/.. = the package root). It never reads the environment: the build checks
 * (stale client notice, close refusal, relay restart) must not be steered by KG_INSTALL_SOURCE_FILE.
 */
export function installRecordPath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', '.install-source.json');
}

/** For the doctor's `Installed from:` line: KG_INSTALL_SOURCE_FILE (tests) or the record beside the package. */
export function installSourcePath(env: NodeJS.ProcessEnv = process.env): string {
  return env.KG_INSTALL_SOURCE_FILE || installRecordPath();
}

/** The record, or null when it is missing or not one of the two known shapes. */
export function readInstallSource(path: string = installSourcePath()): InstallSource | null {
  try {
    if (!existsSync(path)) return null;
    const j = JSON.parse(readFileSync(path, 'utf-8'));
    if (j?.form === 'remote' && typeof j.repo === 'string' && typeof j.ref === 'string' && typeof j.commit === 'string'
      && ['branch', 'tag', 'commit'].includes(j.kind)) return j as InstallSource;
    if (j?.form === 'local' && typeof j.folder === 'string') return { ...j, commit: typeof j.commit === 'string' ? j.commit : '', dirty: j.dirty === true } as InstallSource;
    return null;
  } catch { return null; }
}

const short = (c: string): string => c.slice(0, 7);

/** The `Installed from:` check line (R-3). */
export function formatInstalledFrom(src: InstallSource | null): InstallLine {
  const name = 'Installed from';
  if (!src) return { name, status: 'warn', detail: 'unknown: installed before the release channel or not by install.sh' };
  if (src.form === 'local') {
    const at = src.commit ? ` @ ${short(src.commit)}` : '';
    return { name, status: 'warn', detail: `local folder ${src.folder}${at}${src.dirty ? ', uncommitted changes' : ''} (not a release)` };
  }
  if (src.kind === 'commit') return { name, status: 'ok', detail: `commit ${short(src.commit)} (${src.repo})` };
  return { name, status: 'ok', detail: `${src.ref} @ ${short(src.commit)} (${src.repo})` };
}

/** `git ls-remote <repo> refs/heads/<ref>` within `timeoutMs`; the commit, or null on any failure, timeout or a missing branch. */
export function remoteBranchCommit(repo: string, ref: string, timeoutMs = 3000): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false; let out = '';
    const finish = (v: string | null): void => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(gitBin(), ['ls-remote', repo, `refs/heads/${ref}`], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    } catch { resolve(null); return; }
    // Answered at the deadline even when a killed child's grandchild still holds the pipe open.
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } child.stdout?.destroy(); finish(null); }, timeoutMs);
    child.stdout?.on('data', (d) => { out += d; });
    child.on('error', () => finish(null));
    child.on('close', (code) => {
      if (code !== 0) return finish(null);
      const line = out.split('\n').find((l) => l.endsWith(`\trefs/heads/${ref}`));
      finish(line ? line.split('\t')[0] : null);
    });
  });
}

/** The update warning (R-4), or null: nothing for a tag, a commit, a local install, an up-to-date install or any failure. */
export async function checkUpdate(src: InstallSource | null, timeoutMs = 3000): Promise<InstallLine | null> {
  if (!src || src.form !== 'remote' || src.kind !== 'branch') return null;
  const now = await remoteBranchCommit(src.repo, src.ref, timeoutMs);
  if (!now || now === src.commit) return null;
  return { name: 'Update available', status: 'warn', detail: `${src.ref} is at ${short(now)}, installed ${short(src.commit)} | fix: re-run the installer` };
}
