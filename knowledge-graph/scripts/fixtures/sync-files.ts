/**
 * The names of the item files in a sync folder (sync/chunks, sync/edges): what the readers in src/ take. A running daemon also has a
 * second file `.write-<pid>.tmp` there for a moment (src/sync/write-file.ts), which can be gone when it is read.
 */
import { readdirSync } from 'fs';

export function itemFiles(dir: string): string[] {
  return readdirSync(dir).filter(n => n.endsWith('.json'));
}
