/**
 * The git binary kg starts. On macOS `/usr/bin/git` is the Xcode shim: it asks xcode-select where the developer folder
 * is and then starts the real git, which costs about 35 ms more on every call. This module returns the real binary's
 * path so the shim is skipped, found without starting a process and computed once per process (per PATH / DEVELOPER_DIR).
 *
 * Plain `git` is returned (so a fake git on PATH, Homebrew git or Linux behave as before) unless the first `git` on PATH
 * is `/usr/bin/git`. `KG_GIT` overrides everything (a test seam).
 */
import { accessSync, constants, readlinkSync } from 'fs';
import { delimiter, join } from 'path';

export const SHIM_GIT = '/usr/bin/git';
export const XCODE_SELECT_LINK = '/var/db/xcode_select_link';
/** Tried when DEVELOPER_DIR is unset and the link is missing (newer macOS keeps the selection elsewhere). */
export const FALLBACK_DEVELOPER_DIRS = ['/Applications/Xcode.app/Contents/Developer', '/Library/Developer/CommandLineTools'];

export interface GitBinDeps {
  platform: string;
  env: Record<string, string | undefined>;
  /** The link target, or null when the link is missing. */
  readlink: (path: string) => string | null;
  isExecutable: (path: string) => boolean;
}

export const realDeps: GitBinDeps = {
  platform: process.platform,
  get env() { return process.env; },
  readlink: (p) => { try { return readlinkSync(p); } catch { return null; } },
  isExecutable: (p) => { try { accessSync(p, constants.X_OK); return true; } catch { return false; } },
};

export function resolveGit(d: GitBinDeps = realDeps): string {
  const override = d.env.KG_GIT;
  if (override) return override;
  if (d.platform !== 'darwin') return 'git';
  const first = (d.env.PATH ?? '').split(delimiter).filter(Boolean).map(dir => join(dir, 'git')).find(p => d.isExecutable(p));
  if (first !== SHIM_GIT) return 'git';
  const dirs: string[] = [];
  if (d.env.DEVELOPER_DIR) dirs.push(d.env.DEVELOPER_DIR);
  else {
    const link = d.readlink(XCODE_SELECT_LINK);
    if (link) dirs.push(link); else dirs.push(...FALLBACK_DEVELOPER_DIRS);
  }
  for (const dir of dirs) {
    const bin = join(dir, 'usr', 'bin', 'git');
    if (d.isExecutable(bin)) return bin;
  }
  return 'git';
}

let memo: { key: string; bin: string } | null = null;

/** `resolveGit()` for this process, recomputed only when PATH, DEVELOPER_DIR or KG_GIT changes. */
export function gitBin(): string {
  const e = process.env;
  const key = `${e.PATH ?? ''}\0${e.DEVELOPER_DIR ?? ''}\0${e.KG_GIT ?? ''}`;
  if (!memo || memo.key !== key) memo = { key, bin: resolveGit() };
  return memo.bin;
}
