import { accessSync, chmodSync, constants, lstatSync, readlinkSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { basename, dirname, isAbsolute, join } from 'path';

/** The second file of a save: beside the target, so the rename is one step; named by the process, so two programs never share one. */
export function tempPathFor(filePath: string): string {
  return join(dirname(filePath), `.write-${process.pid}.tmp`);
}

/**
 * Save `data` as the whole content of `filePath` (flow-faults BR-7): a reader gets the old text or the new text, never a
 * cut one. Writing into the file itself would empty it first, under the eyes of git and of a second kg program.
 * Throws what failed, with no second file left behind. `mode`: the permissions of the new file, when they are not the default.
 */
export function writeFileWhole(filePath: string, data: string, mode?: number): void {
  const tmp = tempPathFor(filePath);
  try {
    writeFileSync(tmp, data, { encoding: 'utf-8', mode });
    if (mode !== undefined) chmodSync(tmp, mode); // the umask narrowed it
    renameSync(tmp, filePath);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* never written */ }
    throw e;
  }
}

/**
 * The file a path leads to: each link is followed, also to a file that is not there yet. The folder of a link's target is
 * resolved by the system, never by editing the text: `..` after a linked folder is the parent of the folder linked to.
 */
function leadsTo(path: string, hops = 0): string {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) return path;
  if (hops >= 40) throw new Error(`ELOOP: too many symbolic links, ${path}`);
  const link = readlinkSync(path);
  const to = isAbsolute(link) ? link : `${dirname(path)}/${link}`;
  return leadsTo(join(realpathSync.native(dirname(to)), basename(to)), hops + 1);
}

/**
 * The same save for a settings or config file, which a person may have linked, locked or made private: a link stays and the
 * file it leads to gets the text, the permissions stay, and a write-protected file is refused.
 */
export function writeConfigWhole(filePath: string, data: string): void {
  const target = leadsTo(filePath);
  const old = statSync(target, { throwIfNoEntry: false });
  if (old) accessSync(target, constants.W_OK);
  writeFileWhole(target, data, old && old.mode & 0o777);
}
