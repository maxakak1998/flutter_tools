/**
 * Why a registered project folder is not there (Epic knowle-1x57bbe). One pure, read-only decision shared by the board
 * and `kg projects prune`, so the page and the command never disagree about which entries are gone.
 * Only `readdirSync` is called: nothing is written and no registry helper is used.
 */
import { readdirSync } from 'fs';
import { userInfo } from 'os';
import { join } from 'path';

export type FolderKind = 'present' | 'not_found' | 'disk_not_attached';

const gone = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException)?.code ?? '');

/** Where an external disk shows up: macOS `/Volumes/<disk>`, Linux `/mnt/<disk>` and `/media/<user>/<disk>`. */
export function defaultMounts(): string[] {
  let user = '';
  try { user = userInfo().username; } catch { /* no user name: skip the media root */ }
  return ['/Volumes', '/mnt', ...(user ? [join('/media', user)] : [])];
}

/**
 * `present` when `<folder>/.knowledge-graph` can be listed. When the folder or that subfolder is not there (ENOENT or
 * ENOTDIR): `disk_not_attached` if the path sits under `<mount>/<disk>/` and that disk folder is missing or empty,
 * else `not_found`. Any other error is thrown: the caller shows it as a fault line.
 */
export function classifyFolder(folder: string, mounts: string[] = defaultMounts()): FolderKind {
  try { readdirSync(join(folder, '.knowledge-graph')); return 'present'; }
  catch (e) { if (!gone(e)) throw e; }
  for (const root of mounts) {
    const prefix = root.endsWith('/') ? root : `${root}/`;
    if (!folder.startsWith(prefix)) continue;
    const disk = folder.slice(prefix.length).split('/')[0];
    if (!disk) continue;
    try { if (readdirSync(join(root, disk)).length === 0) return 'disk_not_attached'; }
    catch (e) { if (gone(e)) return 'disk_not_attached'; throw e; }
  }
  return 'not_found';
}
