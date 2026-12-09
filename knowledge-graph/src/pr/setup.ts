/**
 * `kg pr setup` (spec 4.2), step 1 only in sub-project 2: write the shared `pr`
 * section when the shared file has none, and add `.knowledge-graph/settings.local.json`
 * to `.gitignore` through ensureGitignoreEntries. No local file is created.
 * Sub-project 3 adds the skill copy, `--check` and `kg pr remove` here.
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { ensureGitignoreEntries } from '../project.js';
import { PR_DEFAULTS } from './config.js';

export interface SetupResult { settingsPath: string; wroteSection: boolean }

export function setupSettings(projectRoot: string): SetupResult {
  const settingsPath = join(projectRoot, '.knowledge-graph', 'settings.json');
  let obj: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    const parsed: unknown = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error(`${settingsPath} is not a JSON object`);
    obj = parsed as Record<string, unknown>;
  }
  let wroteSection = false;
  if (!(typeof obj.pr === 'object' && obj.pr !== null)) {
    obj.pr = JSON.parse(JSON.stringify(PR_DEFAULTS));
    writeFileSync(settingsPath, `${JSON.stringify(obj, null, 2)}\n`);
    wroteSection = true;
  }
  ensureGitignoreEntries(projectRoot);
  return { settingsPath, wroteSection };
}
