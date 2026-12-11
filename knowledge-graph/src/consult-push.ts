/**
 * The KG push of `kg goal pre-edit` (consult-push R-2, R-4): before an Edit or Write, the file's beads
 * (links R-1 ranking), their decisions and rules, and the strong search hits, as one short block.
 * One time budget covers git, the daemon and the search; a failed part becomes one reason, never a throw.
 * Reads the daemon port file and never starts a daemon. Prints nothing.
 */
import { readFileSync } from 'fs';
import { join, relative, resolve } from 'path';
import type { ProjectInfo } from './project.js';
import { briefsFromSync } from './links/bead-links.js';
import { linksSettings, type LinksSettings } from './links/config.js';
import { runGit } from './links/git-history.js';
import { rankBeadsForFile, relToRoot } from './links/path-rank.js';

/** Total time of the lookup (git, daemon, search), in ms. */
export const PUSH_BUDGET_MS = 2000;
const MAX_BEADS = 3;
const MAX_CHUNKS = 3;
const MAX_HITS = 3;

export interface PushResult {
  /** The block, '' when nothing is relevant (or the lookup failed before anything was found). */
  block: string;
  /** Why a part of the lookup failed; null when every part ran. */
  reason: string | null;
}

interface RpcChunk { id: string; category: string; summary: string; created_at?: string }
interface QueryHit { id: string; metadata: { category: string; summary: string }; similarity?: number }

const clip = (s: string, n = 160): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 3)}...` : t; };

/** `limit` at most; `timeoutMs` passed to every call. `env`/`userFile` reach the layered settings (tests). */
export async function buildPush(i: {
  project: ProjectInfo; filePath: string; sessionId: string; budgetMs?: number; userFile?: string; env?: NodeJS.ProcessEnv;
}): Promise<PushResult> {
  const { project } = i;
  const deadline = Date.now() + (i.budgetMs ?? PUSH_BUDGET_MS);
  const left = (): number => deadline - Date.now();
  const none: PushResult = { block: '', reason: null };
  const reasons: string[] = [];
  const fail = (r: string): void => { if (!reasons.includes(r)) reasons.push(r); };

  const abs = resolve(i.filePath);
  const rel = relative(project.projectDir, abs).split('\\').join('/');
  if (!rel || rel.startsWith('..')) return none; // outside the project
  const file = relToRoot(project.projectDir, project.projectDir, abs);

  // Git: the repository prefix of the project folder (also tells "not a repository" from "git broke").
  const pre = runGit(project.projectDir, ['rev-parse', '--show-prefix'], Math.max(1, left()));
  if (pre.timedOut) return { block: '', reason: 'git timed out' };
  if (!pre.ok) return /not a git repository/i.test(pre.stderr) ? none : { block: '', reason: 'git failed' };
  const heading = `${pre.stdout.trim()}${file}`;

  const settings: LinksSettings = linksSettings(project.projectDir, { userFile: i.userFile, env: i.env });
  const beads = briefsFromSync(project.kgDir);
  const rank = rankBeadsForFile({ root: project.projectDir, file, beads, settings, timeoutMs: Math.max(1, left()) });
  if (rank.missing.some(m => m === 'code: git timed out')) fail('git timed out');
  else if (rank.missing.some(m => m === 'code: not a git repository')) fail('git failed');
  const top = rank.beads.slice(0, MAX_BEADS);

  const syncTitle = new Map(beads.map(b => [b.ref, b.title]));
  const titles = new Map(top.map(b => [b.ref, syncTitle.get(b.ref) ?? '']));
  const chunksOf = new Map<string, RpcChunk[]>();
  let hits: Array<{ id: string; category: string; summary: string; similarity: number }> = [];

  // Daemon: titles, linked decisions and rules, search. Never started here.
  const url = (() => {
    try {
      const port = parseInt(readFileSync(join(project.kgDir, 'daemon.port'), 'utf-8').trim(), 10);
      return port > 0 ? `http://127.0.0.1:${port}` : null;
    } catch { return null; }
  })();
  const rpc = async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
    const ms = left();
    if (ms < 1) throw new Error('lookup timed out');
    const res = await fetch(`${url}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method, params: { ...params, client_session_id: i.sessionId }, id: 1 }),
      signal: AbortSignal.timeout(ms),
    });
    const body = await res.json() as { result?: T; error?: { message?: string } };
    if (body.error) throw new Error(body.error.message ?? `${method} failed`);
    return body.result as T;
  };
  const isTimeout = (e: unknown): boolean => /timed out|timeout|aborted/i.test(`${(e as Error)?.name} ${(e as Error)?.message}`);

  if (!url) fail('no KG daemon running');
  else {
    try {
      for (const b of top) {
        const shown = await rpc<{ issue: { title: string }; linked: RpcChunk[] }>('issue_show', { issue_ref: b.ref });
        if (shown.issue?.title) titles.set(b.ref, shown.issue.title);
        chunksOf.set(b.ref, (shown.linked ?? [])
          .filter(c => c.category === 'decision' || c.category === 'rule')
          .sort((a, c) => (a.created_at ?? '') < (c.created_at ?? '') ? 1 : (a.created_at ?? '') > (c.created_at ?? '') ? -1 : 0)
          .slice(0, MAX_CHUNKS));
      }
    } catch (e) { fail(isTimeout(e) ? 'lookup timed out' : 'KG daemon failed'); }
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
            .map(h => ({ id: h.id, category: h.metadata.category, summary: h.metadata.summary, similarity: h.similarity! }));
        }
      } catch (e) { fail(isTimeout(e) ? 'lookup timed out' : 'KG search failed'); }
    }
  }

  const lines: string[] = [];
  if (top.length) {
    lines.push('Beads of this file (best first):');
    for (const b of top) {
      lines.push(`  ${b.ref} ${clip(titles.get(b.ref) ?? '', 100)}`.trimEnd());
      for (const c of chunksOf.get(b.ref) ?? []) lines.push(`    ${c.category} ${c.id.slice(0, 8)}: ${clip(c.summary)}`);
    }
  }
  if (hits.length) {
    lines.push(`Search hits (similarity >= ${settings.meaning_floor}):`);
    for (const h of hits) lines.push(`  ${h.id.slice(0, 8)} ${h.category}: ${clip(h.summary)} (${h.similarity.toFixed(2)})`);
  }
  return { block: lines.length ? `KG for ${heading}:\n${lines.join('\n')}` : '', reason: reasons[0] ?? null };
}
