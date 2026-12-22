/**
 * The KG note after a shell command (Epic knowle-qvvk5bf; first made by knowle-p4knd8w, dogfood item 6): `kg goal pre-edit`
 * watches Edit and Write only, so a `sed -i`, a formatter or a generator that rewrites a tracked file got no block. `kg goal
 * post-shell` (PostToolUse on Bash) names the beads of the tracked files THIS command wrote:
 *   - the pre hook `kg-shell-start.sh` leaves a start mark per call; only a dirty tracked file whose time is at or after the mark
 *     (rounded down to an even second, the coarsest disk clock: FAT and exFAT keep 2 s) is a candidate; with no mark there is no note;
 *   - a note is the file's path and its first 3 beads (the edit hook's ranking and cache) with their sync-folder titles: no request
 *     to the KG server, no decision line, no hit line;
 *   - at most MAX_NOTES notes per command (a file with no bead, or already shown, uses no slot), newest change first;
 *   - one budget (the push's 2,000 ms) from the hook process's start covers the file listing and every lookup;
 *   - the files that got no lookup go to one `skipped (<reason>): paths` line that holds only this call's files; a failure reason
 *     (git timed out, git failed, no time left) is printed once per agent: the record keeps the reasons of the last command that wrote
 *     a tracked file, and a reason already there is left out (hook-noise R-4); a file whose ranking was cut or failed gets no note.
 * Non-blocking and silent on every error.
 */
import { createHash } from 'crypto';
import { mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { briefsFromSync } from './links/bead-links.js';
import { linksSettings } from './links/config.js';
import { repoAnswerFrom, runGitBefore, type RepoAnswer } from './links/git-history.js';
import { relToRoot } from './links/path-rank.js';
import { projectSettingsRoots } from './pr/settings.js';
import { budgetFromEnv, cachedRank, markerDir, noDeadlineFromEnv, refTips } from './consult-push.js';
import { cutBytes, oneLine } from './hook-block.js';
import type { ProjectInfo } from './project.js';

const MAX_NOTES = 3;
const MAX_BEADS = 3;
const PATH_BYTES = 100;
const TITLE_BYTES = 80;
const BEAD_LINE_BYTES = 100;
const SKIPPED_BYTES = 200;
const SKIP_ORDER = ['git timed out', 'git failed', 'no time left', 'over 3 files'] as const;
type SkipReason = (typeof SKIP_ORDER)[number];
/** The reasons that say the lookup failed (the machine, not the command): printed once per agent. `over 3 files` is about the command. */
const FAILURES: readonly SkipReason[] = ['git timed out', 'git failed', 'no time left'];

/** The one cleaning rule of both hooks: only letters, digits, `_` and `-` stay, so the pre and the post hook build the same name. */
export const cleanId = (s: unknown): string => (typeof s === 'string' ? s.replace(/[^A-Za-z0-9_-]/g, '') : '');

/** `kg-shell-start-<session_id>-<tool_use_id>` in the hook marks folder; null when either id is empty after cleaning. */
export function startMarkPath(sessionId: unknown, toolUseId: unknown, env: NodeJS.ProcessEnv = process.env): string | null {
  const sid = cleanId(sessionId);
  const tid = cleanId(toolUseId);
  return sid && tid ? join(markerDir(env), `kg-shell-start-${sid}-${tid}`) : null;
}

/** The record of what one agent was shown after a shell command: per heading a hash of the bead lines, and the failure reasons of its last writing command (not the edit hook's `kg-pushed-*`). */
const shellPushedFile = (sessionId: string, agentId?: string): string => {
  // cleaned like the start mark: a slash or a line break in an id can never put the record outside the marks folder
  const agent = cleanId(agentId);
  return join(markerDir(), `kg-shell-pushed-${cleanId(sessionId)}${agent ? `-${agent}` : ''}`);
};

interface ShellRecord { notes: Record<string, string>; reasons: string[] }

/** `{ notes, reasons }`; an old record (a flat map of heading to hash) is read as `notes`. */
function readShellPushed(path: string): ShellRecord {
  try {
    const r = JSON.parse(readFileSync(path, 'utf-8')) as unknown;
    if (!r || typeof r !== 'object' || Array.isArray(r)) return { notes: {}, reasons: [] };
    const o = r as { notes?: unknown; reasons?: unknown };
    if (o.notes && typeof o.notes === 'object' && !Array.isArray(o.notes)) {
      return { notes: o.notes as Record<string, string>, reasons: Array.isArray(o.reasons) ? o.reasons.filter((x): x is string => typeof x === 'string') : [] };
    }
    return { notes: r as Record<string, string>, reasons: [] };
  } catch { return { notes: {}, reasons: [] }; }
}

interface Changed { rel: string; abs: string; mtime: number }

/**
 * Tracked files with a change against HEAD (modified, added, renamed, copied; deleted ones left out), newest first, and the repository
 * prefix of `workDir`. Both git calls get the time left of `deadline` (runGitBefore; undefined keeps runGit's 30 s safety limit).
 * The listing's one `rev-parse` also answers the work tree and shallow questions (`lines`), so no file's ranking asks them again.
 * null when the listing fails or runs out of time.
 */
function changedTracked(workDir: string, deadline?: number): { prefix: string; lines: { inside: string; shallow: string; prefix: string }; files: Changed[] } | null {
  const st = runGitBefore(workDir, ['status', '--porcelain=v1', '-z', '--untracked-files=no', '--no-renames'], deadline);
  if (!st.ok) return null;
  const top = runGitBefore(workDir, ['rev-parse', '--show-toplevel', '--is-inside-work-tree', '--is-shallow-repository', '--show-prefix'], deadline);
  if (!top.ok) return null;
  const [topDir, inside = '', shallow = '', prefix = ''] = top.stdout.split('\n').map(l => l.trim());
  const files: Changed[] = [];
  for (const entry of st.stdout.split('\0')) {
    if (entry.length < 4) continue;
    if (entry[0] === 'D' || entry[1] === 'D') continue; // a deleted file has no note to show
    const abs = join(topDir.trim(), entry.slice(3));
    const rel = relToRoot(workDir, workDir, abs);
    if (!rel || rel.startsWith('..')) continue; // outside the project folder
    try { files.push({ rel, abs, mtime: statSync(abs).mtimeMs }); } catch { /* gone */ }
  }
  return { prefix, lines: { inside, shallow, prefix }, files: files.sort((a, b) => b.mtime - a.mtime) };
}

/** `skipped (<reason>): <path>, <path>; (<reason>): <path>`: reasons in SKIP_ORDER, at most 3 paths each then `and N more`, cut to 200 bytes. */
function skippedLine(by: Map<SkipReason, string[]>): string {
  const parts: string[] = [];
  for (const reason of SKIP_ORDER) {
    const paths = by.get(reason) ?? [];
    if (!paths.length) continue;
    parts.push(`(${reason}): ${paths.slice(0, 3).join(', ')}${paths.length > 3 ? ` and ${paths.length - 3} more` : ''}`);
  }
  return parts.length ? cutBytes(`skipped ${parts.join('; ')}`, SKIPPED_BYTES) : '';
}

/**
 * The `Push` items of one Bash call: a note per file this command wrote (at most MAX_NOTES), then the skipped line. `spentMs` is the
 * time the hook process already spent (`performance.now()`): the single budget counts from the process start, as the edit hook's does.
 * Reads and deletes the start mark of the call; no mark, no item. Never throws.
 */
export function shellEditBlocks(o: {
  project: ProjectInfo; sessionId: string; agentId?: string; toolUseId?: unknown; spentMs?: number; exempt: (path: string) => boolean;
}): string[] {
  let markMs: number | null = null;
  const mark = startMarkPath(o.sessionId, o.toolUseId);
  if (mark) {
    try { markMs = statSync(mark).mtimeMs; } catch { /* no mark: no note */ }
    try { unlinkSync(mark); } catch { /* already gone */ }
  }
  if (markMs === null) return [];
  try {
    const { project } = o;
    const deadline = noDeadlineFromEnv() ? undefined : Date.now() + budgetFromEnv() - Math.ceil(o.spentMs ?? 0);
    const left = (): number => (deadline === undefined ? Infinity : deadline - Date.now());
    const listing = changedTracked(project.workDir, deadline);
    if (!listing) return [];
    const floor = Math.floor(markMs / 2000) * 2000; // an even second: FAT and exFAT keep a 2 s clock
    const kept = listing.files.filter(f => f.mtime >= floor && !o.exempt(f.abs));
    if (!kept.length) return [];

    const settings = linksSettings(projectSettingsRoots(project));
    const beads = briefsFromSync(project.kgDir);
    const titleOf = new Map(beads.map(b => [b.ref, b.title]));
    const recordPath = shellPushedFile(o.sessionId, o.agentId);
    const record = readShellPushed(recordPath);
    const before = JSON.stringify(record);
    const items: string[] = [];
    const skipped = new Map<SkipReason, string[]>();
    // One repository answer and one ref-tip answer serve every file of the command; the tips are taken at the first file that needs them.
    let repo: RepoAnswer | undefined;
    let tips: { ok: boolean; stdout: string } | undefined;
    const skip = (reason: SkipReason, path: string): void => { skipped.set(reason, [...(skipped.get(reason) ?? []), path]); };

    for (const f of kept) {
      const heading = `${listing.prefix}${f.rel}`;
      if (items.length >= MAX_NOTES) { skip('over 3 files', heading); continue; }
      if (left() <= 0) { skip('no time left', heading); continue; }
      repo ??= repoAnswerFrom(listing.lines, project.workDir, deadline);
      tips ??= refTips(project.workDir, deadline);
      const rank = cachedRank({ project, file: f.rel, beads, settings, deadline, repo, tips });
      // A cut or failed ranking gives no note: only its skipped entry (a half list of beads would change with the timing).
      if (rank.missing.includes('code: git timed out')) { skip('git timed out', heading); continue; }
      if (rank.missing.includes('code: not a git repository')) { skip('git failed', heading); continue; }
      const lines = rank.beads.slice(0, MAX_BEADS).map(b => {
        const title = cutBytes(oneLine(titleOf.get(b.ref) ?? ''), TITLE_BYTES);
        return cutBytes(`${b.ref} ${title}`.trimEnd(), BEAD_LINE_BYTES);
      });
      if (!lines.length) continue; // no bead: no note, no slot used
      const hash = createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);
      if (record.notes[heading] === hash) continue; // this agent already has these bead lines: no slot used
      record.notes[heading] = hash;
      items.push(`${cutBytes(heading, PATH_BYTES)}\n${lines.join('\n')}`);
    }
    // A command that wrote a tracked file replaces the recorded reasons by its own failures; a reason this agent already got is not printed again.
    const failed = FAILURES.filter(r => skipped.has(r));
    const printed = new Map(skipped);
    for (const r of record.reasons) if (FAILURES.includes(r as SkipReason)) printed.delete(r as SkipReason);
    record.reasons = [...failed];
    if (JSON.stringify(record) !== before) {
      try { mkdirSync(markerDir(), { recursive: true, mode: 0o700 }); writeFileSync(recordPath, JSON.stringify(record)); } catch { /* a read-only folder only costs the dedupe */ }
    }
    const line = skippedLine(printed);
    return line ? [...items, line] : items;
  } catch { return []; }
}

