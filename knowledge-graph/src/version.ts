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
export const KG_FORMAT = 31;

/**
 * Team readiness R9 + sub-project 4: the hash of the shipped artifact set (artifacts.json and every source it names:
 * the protocol rule, the skills, scripts/setup-hooks.sh; src/artifacts.ts artifactsHash). One KG_FORMAT means one
 * artifact set: when you change any of them, raise KG_FORMAT AND set this to the new hash
 * (scripts/team-onboarding-test.ts Part E2 fails until both are done).
 */
export const ARTIFACTS_HASH = '5cb37085818e80ff';
