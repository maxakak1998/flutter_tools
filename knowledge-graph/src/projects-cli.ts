/**
 * `kg projects prune` (Epic knowle-1x57bbe): drop the project-list entries whose folder is gone. Early command: no project,
 * no daemon, any folder; HOME decides the list. Prints one `dropped <folder>` line per entry, then `dropped <n>`, or
 * `nothing to drop`. An entry on a disk that is not attached stays. Exit 1 when the list cannot be read or written
 * (the file is left as it was), 2 for a wrong argument.
 */
import { pruneMissingProjects } from './project.js';
import { classifyFolder } from './project-missing.js';

const USAGE = 'usage: kg projects prune';

export function runProjectsCli(argv: string[]): number {
  const args = argv.slice(1);
  if (args.length !== 1 || args[0] !== 'prune') { console.error(USAGE); return 2; }
  try {
    const dropped = pruneMissingProjects(classifyFolder);
    if (dropped.length === 0) { console.log('nothing to drop'); return 0; }
    for (const folder of dropped) console.log(`dropped ${folder}`);
    console.log(`dropped ${dropped.length}`);
    return 0;
  } catch (e) {
    console.error(`kg projects prune: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}
