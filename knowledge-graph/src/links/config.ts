/**
 * The `links.*` settings of KG links (links spec 10). Read through the layered settings of
 * src/pr/settings.ts (a neutral mechanism: shared `.knowledge-graph/settings.json`, local, user, env);
 * the defaults live here. Keys of later sub-projects (hub_chunk_beads, source_paths, text_paths) are
 * added by them.
 */
import { loadSettings, getSetting } from '../pr/settings.js';

export interface LinksSettings {
  /** Ticket keys of a bead, read from its title and `source` (links 4.1 route 2). */
  ticket_pattern: string;
  /** Globs left out of a footprint; a glob without "/" matches the file name at any depth. */
  ignore_paths: string[];
  /** A commit touching more files than this is a sweep and never a candidate. */
  sweep_files: number;
  /** Absolute and relative floors of a file-history candidate (links 4.1 "Floors"). */
  code_min_score: number;
  code_relative_floor: number;
  /** From this date (YYYY-MM-DD, committer date) a commit names a bead only in a Refs: trailer. */
  refs_only_since: string;
  /** Similarity at or above which another bead is a meaning hint (links 4.3). */
  meaning_floor: number;
  /** Budget of the git reads that run at session start (`kg prime` Files line). */
  git_timeout_ms: number;
}

export const LINKS_DEFAULTS: LinksSettings = {
  ticket_pattern: '\\b[A-Z][A-Z0-9]{1,9}-\\d{2,}\\b',
  ignore_paths: ['.knowledge-graph/**', 'lib/generated/**', '*.g.dart', '*.freezed.dart'],
  sweep_files: 50,
  code_min_score: 3,
  code_relative_floor: 0.5,
  // Links 4.1: "the date sub-project L1 ships" — L1 is f285fe2 of 2026-12-09; the first full day after it.
  refs_only_since: '2026-12-10',
  meaning_floor: 0.55,
  git_timeout_ms: 2000,
};

/** Effective links settings for a project root (null: user and env layers only). Never throws. */
export function linksSettings(projectRoot: string | null, o: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): LinksSettings {
  const out: LinksSettings = { ...LINKS_DEFAULTS, ignore_paths: [...LINKS_DEFAULTS.ignore_paths] };
  let loaded;
  try { loaded = loadSettings({ projectRoot, userFile: o.userFile, env: o.env }); } catch { return out; }
  for (const key of Object.keys(LINKS_DEFAULTS) as Array<keyof LinksSettings>) {
    const v = getSetting(loaded, `links.${key}`);
    const d = LINKS_DEFAULTS[key];
    if (v === undefined || typeof v !== typeof d || Array.isArray(v) !== Array.isArray(d)) continue;
    if (Array.isArray(v) && !v.every(x => typeof x === 'string')) continue;
    (out as unknown as Record<string, unknown>)[key] = v;
  }
  return out;
}
