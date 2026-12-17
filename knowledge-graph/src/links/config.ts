/**
 * The `links.*` settings of KG links (links spec 10). Read through the layered settings of
 * src/pr/settings.ts (a neutral mechanism: shared `.knowledge-graph/settings.json`, local, user, env);
 * the defaults live here.
 */
import { loadSettings, getSetting, type SettingsRoots } from '../pr/settings.js';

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
  /** A chunk linked to more beads than this is a hub and adds nothing to the knowledge kind (links 4.2). */
  hub_chunk_beads: number;
  /** Score at or above which a knowledge-kind bead is shown (links 4.2). */
  knowledge_floor: number;
  /** Translation files searched first for a text's key (`kg links --text`, links 7.3); globs of `git ls-files`. */
  text_paths: string[];
  /** Pathspecs the `git log -S` of a text lookup is limited to; empty = the whole repository. */
  source_paths: string[];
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
  hub_chunk_beads: 8,
  knowledge_floor: 2.0,
  text_paths: ['assets/translations/**'],
  source_paths: [],
};

/** Effective links settings for a project root (null: user and env layers only). Never throws. */
export function linksSettings(roots: string | null | SettingsRoots, o: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): LinksSettings {
  const out: LinksSettings = { ...LINKS_DEFAULTS, ignore_paths: [...LINKS_DEFAULTS.ignore_paths] };
  let loaded;
  try { loaded = loadSettings({ ...(typeof roots === 'object' && roots ? roots : { projectRoot: roots }), userFile: o.userFile, env: o.env }); } catch { return out; }
  for (const key of Object.keys(LINKS_DEFAULTS) as Array<keyof LinksSettings>) {
    const v = getSetting(loaded, `links.${key}`);
    const d = LINKS_DEFAULTS[key];
    if (v === undefined || typeof v !== typeof d || Array.isArray(v) !== Array.isArray(d)) continue;
    if (Array.isArray(v) && !v.every(x => typeof x === 'string')) continue;
    (out as unknown as Record<string, unknown>)[key] = v;
  }
  return out;
}
