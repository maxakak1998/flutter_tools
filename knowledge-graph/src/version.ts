import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

let cachedVersion: string | null = null;

export function getRuntimeVersion(): string {
  if (cachedVersion) {
    return cachedVersion;
  }

  try {
    const currentDir = dirname(fileURLToPath(import.meta.url));
    const packageJsonPath = join(currentDir, '..', 'package.json');
    const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf-8')) as { version?: string };
    cachedVersion = typeof pkg.version === 'string' && pkg.version.length > 0 ? pkg.version : 'unknown';
  } catch {
    cachedVersion = 'unknown';
  }

  return cachedVersion;
}

/**
 * Team readiness R9: the sync format this build reads and writes. Raise it with every change that adds a
 * synced field or changes a shipped artifact. A project's `.knowledge-graph/config.json` carries
 * `kg_format` (the daemon raises it to this value at start); a kg whose KG_FORMAT is lower still imports
 * but never exports into that project, and its `kg init` refuses.
 */
export const KG_FORMAT = 1;
