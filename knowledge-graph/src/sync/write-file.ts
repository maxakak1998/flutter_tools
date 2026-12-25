import { renameSync, unlinkSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

/** The second file of a save: beside the target, so the rename is one step; named by the process, so two programs never share one. */
export function tempPathFor(filePath: string): string {
  return join(dirname(filePath), `.write-${process.pid}.tmp`);
}

/**
 * Save `data` as the whole content of `filePath` (flow-faults BR-7): a reader gets the old text or the new text, never a
 * cut one. Writing into the file itself would empty it first, under the eyes of git and of a second kg program.
 * Throws what failed, with no second file left behind.
 */
export function writeFileWhole(filePath: string, data: string): void {
  const tmp = tempPathFor(filePath);
  try {
    writeFileSync(tmp, data, 'utf-8');
    renameSync(tmp, filePath);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* never written */ }
    throw e;
  }
}
