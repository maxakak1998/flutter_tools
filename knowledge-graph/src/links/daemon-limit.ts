// The limit of a call that a typed `kg` command makes to the daemon, for the modules that may not import the storage.
import { join } from 'path';
import { repairAwareTimeout } from '../storage/compact.js';

export { keepPlainLimits } from '../storage/compact.js';

/** The limit of a call to this project's daemon: a repair of the database does not use it up. */
export const daemonLimit = (project: { kgDir: string }, ms: number): AbortSignal => repairAwareTimeout(join(project.kgDir, 'data', 'knowledge'), ms);
