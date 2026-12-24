/**
 * The KG push of `kg goal pre-edit` (consult-push R-2, R-3, R-4): before an Edit or Write, the file's beads
 * (links R-1 ranking), their decisions and rules, and the strong search hits, as one short block.
 * One time budget covers git, the daemon and the search, and counts from the start of the hook process (`spentMs`); a
 * failed part becomes one reason, never a throw.
 * The same block is not shown twice to one agent, and the same reason is not repeated (a record per agent in the
 * hook marks folder). Reads the daemon port file and never starts a daemon. Prints nothing.
 */
import { doubtSuffix } from './verdicts.js';
import { createHash } from 'crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { join, relative, resolve } from 'path';
import type { ProjectInfo } from './project.js';
import { isArchived } from './types.js';
import { briefsFromSync, type BeadBrief } from './links/bead-links.js';
import { linksSettings, type LinksSettings } from './links/config.js';
import { repoAnswer, runGitBefore, type RepoAnswer } from './links/git-history.js';
import { rankBeadsForFile, relToRoot, type FileRank } from './links/path-rank.js';
import { projectSettingsRoots } from './pr/settings.js';

/** Total time of the lookup (git, daemon, search), in ms. `KG_PUSH_BUDGET_MS` overrides it (tests on a loaded machine). */
export const PUSH_BUDGET_MS = 2000;
export const budgetFromEnv = (): number => { const n = Number(process.env.KG_PUSH_BUDGET_MS); return n > 0 ? n : PUSH_BUDGET_MS; };
/** Test-only: `KG_PUSH_NO_DEADLINE=1` runs the lookup with no deadline at all, so a check of what the push says cannot fail on speed. The default is unchanged. */
export const noDeadlineFromEnv = (): boolean => process.env.KG_PUSH_NO_DEADLINE === '1';
const MAX_BEADS = 3;
const MAX_CHUNKS = 3;
const MAX_HITS = 3;

export interface PushResult {
  /** The block, '' when nothing is relevant (or the lookup failed before anything was found). */
  block: string;
  /** The repository-relative path in the block's heading; '' when there is no block. */
  heading: string;
  /** Why a part of the lookup failed; null when every part ran. */
  reason: string | null;
}

interface RpcChunk { id: string; category: string; summary: string; created_at?: string; lifecycle?: string; tags?: string[]; superseded?: boolean; doubt?: string }
interface QueryHit { id: string; metadata: { category: string; summary: string }; similarity?: number; doubt?: string }

const clip = (s: string, n = 160): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 3)}...` : t; };

// ---- the per-file ranking cache (M6): the git ranking is the slow part and only changes when a ref moves ----

/** Ranked files of one project under one key (hash of the ref tips, the ranking settings and the bead refs). */
interface RankCache { key: string; files: Record<string, FileRank> }
const RANK_CACHE_FILES = 200;
const rankCachePath = (projectDir: string): string => join(markerDir(), `kg-rank-${createHash('sha256').update(projectDir).digest('hex').slice(0, 12)}`);

function readRankCache(path: string, key: string): RankCache {
  try {
    const c = JSON.parse(readFileSync(path, 'utf-8')) as Partial<RankCache>;
    if (c.key === key && c.files && typeof c.files === 'object') return { key, files: c.files };
  } catch { /* no cache yet, or an unreadable one */ }
  return { key, files: {} };
}

function ensureMarkerDir(): void { mkdirSync(markerDir(), { recursive: true, mode: 0o700 }); }

/** The ref tips the ranking cache is keyed by (`for-each-ref`, one program); a caller that ranks several files runs it once and passes it to `cachedRank`. */
export function refTips(workDir: string, deadline?: number): { ok: boolean; stdout: string } {
  return runGitBefore(workDir, ['for-each-ref', '--format=%(objectname)', 'refs/heads', 'refs/remotes', 'refs/tags'], deadline);
}

/**
 * The ranking of one file's beads through the per-file cache (M6), shared by the edit hook's push and the shell hook's note:
 * under (ref tips, ranking settings, bead refs) the ranking only changes when a ref moves. Every git call gets the time left
 * to `deadline` (epoch ms) and none starts once it has passed. Never throws; a cut-short ranking says so in `missing`.
 */
export function cachedRank(i: { project: ProjectInfo; file: string; beads: BeadBrief[]; settings: LinksSettings; deadline?: number; repo?: RepoAnswer; tips?: { ok: boolean; stdout: string } }): FileRank {
  const { project, file, beads, settings, deadline, repo } = i;
  // The ranking is cached per file under (ref tips, ranking settings, bead refs): it only changes when a ref moves. A caller that
  // ran for-each-ref already (the shell hook, once per command) passes the answer in `tips`.
  const tips = i.tips ?? refTips(project.workDir, deadline);
  const cacheKey = tips.ok ? createHash('sha256').update(JSON.stringify([tips.stdout, settings.refs_only_since, settings.sweep_files, settings.ignore_paths, beads.map(b => b.ref).sort()])).digest('hex') : '';
  const cachePath = rankCachePath(project.workDir);
  const cache = cacheKey ? readRankCache(cachePath, cacheKey) : null;
  const rank: FileRank = cache?.files[file] ?? rankBeadsForFile({ root: project.workDir, file, beads, settings, deadline, repo });
  // Never cache a cut-short ranking, nor one made on a shallow clone (`git fetch --unshallow` would not change the ref tips).
  if (cache && !cache.files[file] && !rank.missing.some(m => /timed out|not a git repository|\(shallow\)/.test(m))) {
    cache.files[file] = rank;
    const names = Object.keys(cache.files);
    for (const n of names.slice(0, Math.max(0, names.length - RANK_CACHE_FILES))) delete cache.files[n];
    try {
      ensureMarkerDir();
      const tmp = `${cachePath}.${process.pid}.tmp`; // temp file + rename: a parallel hook never reads half a file
      writeFileSync(tmp, JSON.stringify(cache));
      renameSync(tmp, cachePath);
    } catch { /* a read-only folder only costs speed */ }
  }
  return rank;
}

/**
 * The time budget counts from the start of the hook process: `spentMs` is what the hook already spent before the push
 * (`performance.now()`), taken out of the budget, so `deadline = now + budget - spentMs`. A caller that passes none keeps
 * the budget's start at this call. The lookup is the git calls and the daemon calls (`/health`, each `/rpc`); a call is
 * never started with no time left: before the first git call the answer is `lookup timed out`, before a later git call
 * `git timed out`, before a daemon call `lookup timed out`. `env`/`userFile` reach the layered settings (tests).
 */
export async function buildPush(i: {
  project: ProjectInfo; filePath: string; sessionId: string; budgetMs?: number; spentMs?: number; noDeadline?: boolean; userFile?: string; env?: NodeJS.ProcessEnv;
}): Promise<PushResult> {
  const { project } = i;
  // whole ms: spentMs is a fractional performance.now(), and AbortSignal.timeout(left()) throws on a fraction
  const deadline = (i.noDeadline ?? noDeadlineFromEnv()) ? undefined : Date.now() + (i.budgetMs ?? budgetFromEnv()) - Math.ceil(i.spentMs ?? 0);
  const left = (): number => deadline === undefined ? Infinity : deadline - Date.now();
  const timeoutSignal = (): AbortSignal | undefined => deadline === undefined ? undefined : AbortSignal.timeout(left());
  const none: PushResult = { block: '', heading: '', reason: null };
  const reasons: string[] = [];
  const fail = (r: string): void => { if (!reasons.includes(r)) reasons.push(r); };

  const abs = resolve(i.filePath);
  const rel = relative(project.workDir, abs).split('\\').join('/');
  if (!rel || rel.startsWith('..')) return none; // outside the project
  const file = relToRoot(project.workDir, project.workDir, abs);

  if (left() <= 0) return { ...none, reason: 'lookup timed out' }; // the budget went before the push: no git, no port file, no request

  // Git: one rev-parse answers work tree, shallow clone and the project folder's prefix (also tells "not a repository" from "git broke").
  const repo = repoAnswer(project.workDir, deadline);
  if (repo.missing.includes('code: git timed out')) return { ...none, reason: 'git timed out' };
  if (!repo.ok) return repo.broke ? { ...none, reason: 'git failed' } : none;
  const heading = `${repo.prefix}${file}`;

  const settings: LinksSettings = linksSettings(projectSettingsRoots(project), { userFile: i.userFile, env: i.env });
  const beads = briefsFromSync(project.kgDir);
  const rank = cachedRank({ project, file, beads, settings, deadline, repo });
  if (rank.missing.some(m => m === 'code: git timed out')) fail('git timed out');
  else if (rank.missing.some(m => m === 'code: not a git repository')) fail('git failed');
  // A ranking cut short shows its reason alone (hook-noise R-2): a half list of beads would change with the timing and be pushed
  // again, and the time that is left is not spent on a daemon call for it.
  if (reasons.includes('git timed out')) return { block: '', heading, reason: 'git timed out' };
  const top = rank.beads.slice(0, MAX_BEADS);

  const syncTitle = new Map(beads.map(b => [b.ref, b.title]));
  const titles = new Map(top.map(b => [b.ref, syncTitle.get(b.ref) ?? '']));
  const chunksOf = new Map<string, RpcChunk[]>();
  let hits: Array<{ id: string; category: string; summary: string; similarity: number; doubt?: string }> = [];

  // Daemon: titles, linked decisions and rules, search. Never started here.
  const isTimeout = (e: unknown): boolean => /timed out|timeout|aborted/i.test(`${(e as Error)?.name} ${(e as Error)?.message}`);
  // A port file alone is not a daemon (a crash leaves it behind, a port may be reused): one /health call within the
  // budget, and its project_id must be this project's, as in getDaemonUrl (cli.ts). A foreign daemon's hits never show.
  let url: string | null = null;
  let healthTimedOut = false;
  try {
    const port = parseInt(readFileSync(join(project.kgDir, 'daemon.port'), 'utf-8').trim(), 10);
    if (port > 0 && left() <= 0) healthTimedOut = true; // the budget went on git: a timeout, not a missing daemon
    else if (port > 0) {
      const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: timeoutSignal() });
      const h = await res.json() as { status?: string; project_id?: string };
      if (h.status === 'ok' && h.project_id === project.projectId) url = `http://127.0.0.1:${port}`;
    }
  } catch (e) { healthTimedOut = isTimeout(e); /* refused or stale port: no daemon */ }
  const rpc = async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
    const ms = left();
    if (ms <= 0) throw new Error('lookup timed out');
    const res = await fetch(`${url}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method, params: { ...params, client_session_id: i.sessionId }, id: 1 }),
      signal: timeoutSignal(),
    });
    const body = await res.json() as { result?: T; error?: { message?: string } };
    if (body.error) throw new Error(body.error.message ?? `${method} failed`);
    return body.result as T;
  };
  if (!url) fail(healthTimedOut ? 'lookup timed out' : 'no KG daemon running');
  else {
    // One request for every top bead (hook-speed R-5). A bead the server does not know yet (pulled, not imported) is in `missing`
    // and keeps its sync title. No request for a ranking with no beads.
    if (top.length) {
      try {
        const got = await rpc<{ beads?: Array<{ issue_ref: string; title: string; linked?: RpcChunk[] }> }>('issue_briefs', { issue_refs: top.map(b => b.ref) });
        for (const b of got.beads ?? []) {
          if (b.title) titles.set(b.issue_ref, b.title);
          chunksOf.set(b.issue_ref, (b.linked ?? [])
            .filter(c => (c.category === 'decision' || c.category === 'rule') && c.lifecycle !== 'refuted' && !isArchived(c) && !c.superseded)
            .sort((a, c) => (a.created_at ?? '') < (c.created_at ?? '') ? 1 : (a.created_at ?? '') > (c.created_at ?? '') ? -1 : 0)
            .slice(0, MAX_CHUNKS));
        }
      } catch (e) {
        // A cut or failed request leaves the sync titles and no decision line (hook-noise R-3); an older server answers `Unknown method`.
        if (isTimeout(e)) fail('lookup timed out'); else fail('KG daemon failed');
      }
    }
    if (!reasons.includes('lookup timed out')) {
      try {
        const query = [heading, ...top.map(b => titles.get(b.ref) ?? '')].filter(Boolean).join(' ');
        const r = await rpc<{ chunks?: QueryHit[]; total?: number }>('knowledge_query', { query });
        const all = r.chunks ?? [];
        // A reply whose hits carry no similarity (keyword-only fallback, or an old daemon) is a failed search.
        if (all.length && !all.some(h => typeof h.similarity === 'number')) fail('KG search fell back to keywords (Ollama down?)');
        else {
          const taken = new Set([...chunksOf.values()].flat().map(c => c.id));
          const beadTitles = new Set(top.map(b => titles.get(b.ref)));
          hits = all
            .filter(h => typeof h.similarity === 'number' && h.similarity >= settings.meaning_floor)
            .filter(h => !taken.has(h.id) && !(h.metadata.category === 'issue' && beadTitles.has(h.metadata.summary)))
            .sort((a, b) => b.similarity! - a.similarity!)
            .slice(0, MAX_HITS)
            .map(h => ({ id: h.id, category: h.metadata.category, summary: h.metadata.summary, similarity: h.similarity!, doubt: h.doubt }));
        }
      } catch (e) { fail(isTimeout(e) ? 'lookup timed out' : 'KG search failed'); }
    }
  }

  // The block text: the path, then (one level deeper, under the hook's label) one line per bead, its decisions and
  // rules two spaces under it, then the hit lines. The layout of the whole block is `hook-block.ts`'s.
  const lines: string[] = [];
  for (const b of top) {
    lines.push(`${b.ref} ${clip(titles.get(b.ref) ?? '', 100)}`.trimEnd());
    for (const c of chunksOf.get(b.ref) ?? []) lines.push(`  ${c.category} ${c.id.slice(0, 8)}: ${clip(c.summary)}${doubtSuffix(c.doubt)}`);
  }
  for (const h of hits) lines.push(`${h.id.slice(0, 8)} ${h.category}: ${clip(h.summary)} (${h.similarity.toFixed(2)})${doubtSuffix(h.doubt)}`);
  return { block: lines.length ? `${heading}\n${lines.join('\n')}` : '', heading: lines.length ? heading : '', reason: reasons[0] ?? null };
}

// ---- the record of what one agent was shown (R-3) ----

interface PushedRecord { blocks: Record<string, string>; reason: string | null }

/** The hook marks folder of the generated shell hooks (`${TMPDIR:-/tmp}/claude-kg-hooks-<uid>`). */
export function markerDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.TMPDIR || '/tmp', `claude-kg-hooks-${process.getuid?.() ?? 0}`);
}

/** `kg-pushed-<session_id>[-<agent_id>]`, the same actor key as kg_marker_key in the generated hooks. */
export function pushedFile(sessionId: string, agentId?: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(markerDir(env), `kg-pushed-${sessionId}${agentId ? `-${agentId}` : ''}`);
}

function readPushed(path: string): PushedRecord {
  try {
    const r = JSON.parse(readFileSync(path, 'utf-8')) as Partial<PushedRecord>;
    return { blocks: r.blocks && typeof r.blocks === 'object' ? r.blocks : {}, reason: typeof r.reason === 'string' ? r.reason : null };
  } catch { return { blocks: {}, reason: null }; }
}

/**
 * The `Push:` item the hook adds for one edit: the block (path, beads, decisions, hits) unless this agent already got
 * the identical one for the file, plus one `<reason>` line unless it is the reason it got last. '' when there is
 * nothing to say. Never throws.
 */
export async function consultPush(i: {
  project: ProjectInfo; filePath: string; sessionId: string; agentId?: string; budgetMs?: number; spentMs?: number; userFile?: string; env?: NodeJS.ProcessEnv;
}): Promise<string> {
  try {
    const push = await buildPush(i);
    const path = pushedFile(i.sessionId, i.agentId);
    const rec = readPushed(path);
    let text = '';
    let changed = false;
    if (push.block) {
      const hash = createHash('sha256').update(push.block).digest('hex').slice(0, 16);
      if (rec.blocks[push.heading] !== hash) { text = push.block; rec.blocks[push.heading] = hash; changed = true; }
    }
    if (push.reason) {
      if (rec.reason !== push.reason) {
        const path = push.heading || relative(i.project.workDir, resolve(i.filePath)).split('\\').join('/');
        text = `${text || path}\n${push.reason}`;
        rec.reason = push.reason; changed = true;
      }
    } else if (rec.reason !== null) { rec.reason = null; changed = true; } // a lookup succeeded: the reason may show again
    if (changed) {
      try { ensureMarkerDir(); writeFileSync(path, JSON.stringify(rec)); } catch { /* a read-only folder only costs the dedupe */ }
    }
    return text;
  } catch { return ''; }
}
