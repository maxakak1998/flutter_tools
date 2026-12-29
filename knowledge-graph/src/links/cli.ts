/**
 * `kg links` (links spec 7.3): which beads relate to a bead, or what touched a path or a commit; and
 * `kg links confirm`, a person's link between two beads (terminal only, links 8). Dispatched before the
 * global parseArgs (like `kg pr`), so `kg links --text "TypeError: x"` is never read as serve:PORT.
 * Git runs here, in the CLI process. The only file under src/links that prints.
 */
import { relative, resolve } from 'path';
import { discoverProject, type ProjectInfo } from '../project.js';
import { cliSessionId, resolveRoot } from '../session-store.js';
import { EXIT, UsageError, err, out, parseFlags, startDir } from '../pr/cli.js';
import { healthyDaemonUrl } from '../pr/bead.js';
import { daemonLimit } from './daemon-limit.js';
import { git } from '../pr/diff-hash.js';
import { BEAD_RELATIONS, briefsFromSync } from './bead-links.js';
import { computeRelated, type RelatedBase, type RelatedResult } from './related.js';
import { linksSettings } from './config.js';
import { writeLinksCache } from './cache.js';
import { formatPathLinks, formatRelatedText, type PathLinks } from './format.js';
import { rankBeadsForFile, relToRoot } from './path-rank.js';
import { projectSettingsRoots } from '../pr/settings.js';

const USAGE = 'usage: kg links <ref> | <chunk id or 8+ char prefix> | --path P [--path P2 ...] | --commit SHA | --text "..." [--all] [--json] [--session ID]\n'
  + '       kg links confirm <ref> <other> --relation fixes|fixed_by|related|rejected [--by NAME] [--note TEXT] [--session ID]';

export interface LinksArgs { ref?: string; paths: string[]; commit?: string; text?: string; json: boolean; all: boolean; session?: string }

export function parseLinksArgs(args: string[]): LinksArgs {
  const a: LinksArgs = { paths: [], json: false, all: false };
  for (let k = 0; k < args.length; k++) {
    const w = args[k];
    const value = (): string => {
      const v = args[++k];
      if (v === undefined || v.startsWith('--')) throw new UsageError(`${w} needs a value`);
      return v;
    };
    if (w === '--json') a.json = true;
    else if (w === '--all') a.all = true;
    else if (w === '--path') a.paths.push(value());
    else if (w === '--commit') a.commit = value();
    else if (w === '--session') a.session = value();
    else if (w === '--text') { a.text = value(); if (!a.text.trim()) throw new UsageError('text is empty'); }
    else if (w.startsWith('--')) throw new UsageError(`unknown flag ${w}`);
    else if (!a.ref) a.ref = w;
    else throw new UsageError(`one bead ref only (got ${a.ref} and ${w})`);
  }
  if (Number(!!a.ref) + Number(a.paths.length > 0) + Number(!!a.commit) + Number(a.text !== undefined) !== 1) throw new UsageError(USAGE);
  return a;
}

export async function daemonRpc(url: string, method: string, params: Record<string, unknown>, sessionId: string, project: ProjectInfo): Promise<unknown> {
  const res = await fetch(`${url}/rpc`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method, params: { ...params, client_session_id: sessionId }, id: 1 }),
    signal: daemonLimit(project, 15000),
  });
  const body = await res.json() as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message ?? `${method} failed`);
  return body.result;
}

/** The stored and meaning parts: a healthy daemon of this project when a session id is known, else the sync folder. */
export async function relatedBase(project: ProjectInfo, ref: string | undefined, sessionId: string, more: { text?: string; chunkId?: string } = {}): Promise<RelatedBase> {
  if (sessionId) {
    const url = await healthyDaemonUrl(project);
    if (url) {
      let root = sessionId;
      try { root = resolveRoot(sessionId); } catch { /* the id itself */ }
      try {
        return await daemonRpc(url, 'issue_related', { issue_ref: ref ?? '', text: more.text ?? '', chunk_id: more.chunkId ?? '', with_meaning: true, session_id: root }, sessionId, project) as RelatedBase;
      } catch (e) {
        if (/not found/i.test((e as Error).message)) throw new UsageError((e as Error).message);
        // any other daemon failure: fall back to the sync folder
      }
    }
  }
  if (more.chunkId) throw new UsageError('a chunk lookup needs a running daemon for this project | fix: open a Claude Code session in this project (or run kg serve), then run the command again');
  return { beads: briefsFromSync(project.kgDir), meaning: [], current_issue: null, missing: ref ? ['meaning: daemon not running', 'knowledge: daemon not running'] : more.text !== undefined ? ['meaning: daemon not running'] : [] };
}

export async function runLinks(a: LinksArgs, o: { root: string; cwd?: string; sessionId: string; userFile?: string; env?: NodeJS.ProcessEnv }): Promise<RelatedResult> {
  const project = discoverProject(o.root);
  if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level | fix: kg init');
  // A ref that is no bead but looks like a chunk id (8+ hex characters, dashes allowed) is a chunk subject.
  const chunkId = a.ref && !briefsFromSync(project.kgDir).some(b => b.ref === a.ref) && /^[0-9a-f][0-9a-f-]{7,}$/i.test(a.ref) ? a.ref : undefined;
  const base = await relatedBase(project, chunkId ? undefined : a.ref, o.sessionId, { text: a.text, chunkId });
  const paths = a.paths.map(p => relative(project.workDir, resolve(o.cwd ?? o.root, p)) || '.');
  try {
    const result = computeRelated({
      subject: a.text !== undefined ? { text: a.text } : chunkId ? { chunk_id: chunkId } : a.ref ? { issue_ref: a.ref } : a.commit ? { commit: a.commit } : { paths },
      base, root: project.workDir, kgDir: project.kgDir,
      settings: linksSettings(projectSettingsRoots(project), { userFile: o.userFile, env: o.env }),
      all: a.all, userFile: o.userFile, env: o.env,
    });
    // The cache `kg prime` reads: the whole answer for a bead (not --all, never a text, chunk, path or commit).
    if (a.ref && !chunkId && !a.all) writeLinksCache(project.kgDir, a.ref, result);
    return result;
  } catch (e) {
    if (/not found/i.test((e as Error).message)) throw new UsageError((e as Error).message);
    throw e;
  }
}

/** `kg links --path`: one ranked list of beads per file (consult-push R-1); `root` is the folder the command runs from. */
export async function runPathLinks(a: LinksArgs, o: { root: string; cwd?: string; sessionId: string; userFile?: string; env?: NodeJS.ProcessEnv }): Promise<PathLinks> {
  const project = discoverProject(o.root);
  if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level | fix: kg init');
  const base = await relatedBase(project, undefined, o.sessionId);
  const settings = linksSettings(projectSettingsRoots(project), { userFile: o.userFile, env: o.env });
  const byRef = new Map(base.beads.map(b => [b.ref, b]));
  const missing = new Set<string>();
  const files = a.paths.map(p => {
    const rank = rankBeadsForFile({ root: project.workDir, file: relToRoot(project.workDir, o.cwd ?? o.root, p), beads: base.beads, settings });
    rank.missing.forEach(m => missing.add(m));
    return {
      file: p,
      history: rank.history,
      beads: rank.beads.map(b => ({ ...b, title: byRef.get(b.ref)?.title ?? '', status: byRef.get(b.ref)?.status ?? 'unknown' })),
    };
  });
  return { files, missing: [...missing] };
}

export interface ConfirmOptions { root: string; ref: string; other: string; relation: string; by: string; note: string; sessionId: string }

/** `kg links confirm` after the terminal check: a person's link, written by the daemon (links 7.3, 8). */
export async function runConfirm(o: ConfirmOptions): Promise<string> {
  const project = discoverProject(o.root);
  if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level | fix: kg init');
  if (!(BEAD_RELATIONS as readonly string[]).includes(o.relation)) throw new UsageError(`--relation must be one of ${BEAD_RELATIONS.join(', ')}`);
  if (o.relation === 'rejected' && !o.note.trim()) throw new UsageError('a rejected link needs --note (the reason)');
  const url = await healthyDaemonUrl(project);
  if (!url) throw new UsageError('no running daemon for this project (kg links confirm never starts one) | fix: open a Claude Code session in this project, then run the command again');
  const r = await daemonRpc(url, 'issue_relate', { issue_ref: o.ref, other_ref: o.other, relation: o.relation, note: o.note, by: o.by, session_id: o.sessionId }, o.sessionId, project) as { stored_on: string };
  return `recorded: ${o.ref} ${o.relation} ${o.other}, confirmed by ${o.by} (stored on ${r.stored_on}; its sync file is written within seconds)`;
}

async function confirmCommand(args: string[]): Promise<number> {
  const { flags, positional } = parseFlags(args, { relation: 'string', by: 'string', note: 'string', session: 'string' });
  const [ref, other] = positional;
  if (!ref || !other || typeof flags.relation !== 'string') throw new UsageError(USAGE);
  if (!process.stdin.isTTY) throw new UsageError('kg links confirm needs a terminal: a person confirms a link (run it yourself, not through an agent)');
  const sessionId = cliSessionId(typeof flags.session === 'string' ? flags.session : undefined);
  if (!sessionId) throw new UsageError('no session id | fix: pass --session <id> (kg prime prints it as "Session: <id>"; `kg session list` lists ids; CLAUDE_CODE_SESSION_ID is set only inside Claude Code)');
  const project = discoverProject(startDir());
  const by = typeof flags.by === 'string' ? flags.by.trim() : project ? git(project.projectDir, ['config', 'user.name']).stdout.trim() : '';
  if (!by) throw new UsageError('no name | fix: pass --by NAME, or set git config user.name');
  if (by.startsWith('agent:')) throw new UsageError('--by names a person, not an agent');
  out(await runConfirm({ root: startDir(), ref, other, relation: flags.relation, by, note: typeof flags.note === 'string' ? flags.note : '', sessionId }));
  return EXIT.OK;
}

/** argv = process.argv.slice(2), so argv[0] is 'links'. Exit 0 ok, 1 refused by the daemon or failed, 2 usage. */
export async function runLinksCli(argv: string[]): Promise<number> {
  const args = argv.slice(1);
  try {
    if (args[0] === '--help' || args[0] === '-h') { err(USAGE); return EXIT.OK; }
    if (args[0] === 'confirm') return await confirmCommand(args.slice(1));
    const a = parseLinksArgs(args);
    const o = { root: startDir(), cwd: process.cwd(), sessionId: cliSessionId(a.session) };
    const r = a.paths.length ? await runPathLinks(a, o) : await runLinks(a, o);
    if (a.json) out(JSON.stringify(r, null, 2));
    else process.stdout.write('files' in r ? formatPathLinks(r) : formatRelatedText(r));
    return EXIT.OK;
  } catch (e) {
    err(`kg links: ${(e as Error).message}`);
    return e instanceof UsageError ? EXIT.USAGE : EXIT.NEGATIVE;
  }
}
