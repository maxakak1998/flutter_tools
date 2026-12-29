/**
 * `kg promises` (Epic knowle-n53hs7h): the decisions whose promised work is not done, and
 * `kg promises set <decision id> <bead ref>... | none`, which gives an existing decision its work field
 * through the daemon (`decision_set_work`). Dispatched before the global parser, like `kg links`.
 */
import { readdirSync } from 'fs';
import { join } from 'path';
import { discoverProject } from './project.js';
import { cliSessionId } from './session-store.js';
import { EXIT, UsageError, err, startDir } from './pr/cli.js';
import { healthyDaemonUrl } from './pr/bead.js';
import { daemonRpc } from './links/cli.js';
import { openPromises, formatPromises, brokenItemFiles, brokenFileWarning } from './promises.js';

const USAGE = 'usage: kg promises [--json]\n       kg promises set <decision id> <bead ref>... | none [--session ID]';

export interface SetArgs { id: string; work: string[]; session?: string }

export function parseSetArgs(args: string[]): SetArgs {
  const rest: string[] = [];
  let session: string | undefined;
  for (let k = 0; k < args.length; k++) {
    if (args[k] === '--session') {
      session = args[++k];
      if (!session || session.startsWith('--')) throw new UsageError('--session needs a value');
    } else if (args[k].startsWith('--')) throw new UsageError(`unknown flag ${args[k]}`);
    else rest.push(args[k]);
  }
  const [id, ...work] = rest;
  if (!id || work.length === 0) throw new UsageError(USAGE);
  return { id, work, session };
}

/**
 * The short id `kg promises` prints is a sync id prefix: expand it to the one sync file it names.
 * No match: returned unchanged (a chunk id or chunk-id prefix, resolved by the daemon).
 */
export function expandSyncId(kgDir: string, id: string): string {
  let names: string[];
  try { names = readdirSync(join(kgDir, 'sync', 'chunks')); } catch { return id; }
  const hits = names.filter(n => n.endsWith('.json') && n.startsWith(id)).map(n => n.slice(0, -'.json'.length));
  if (hits.includes(id) || hits.length === 0) return id;
  if (hits.length > 1) throw new UsageError(`ambiguous id ${id}: ${hits.slice(0, 5).join(', ')} | fix: pass more characters`);
  return hits[0];
}

/** The confirmation line of `kg promises set`: the id the person gave (the shared id `kg promises` lists), never the daemon's local chunk id. */
export function setLine(typed: string, expanded: string, work: string[]): string {
  const shown = expanded === typed ? typed : expanded.slice(0, 8); // a prefix expanded to its sync id shows 8 characters; anything else as typed
  return `${shown} work: ${work.join(', ')} (its sync file is written within seconds)`;
}

/** `kg promises set`: one daemon call, never starts a daemon. */
export async function runSet(a: SetArgs, root: string): Promise<string> {
  const project = discoverProject(root);
  if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level | fix: kg init');
  const sessionId = cliSessionId(a.session);
  if (!sessionId) throw new UsageError('no session id | fix: pass --session <id> (kg prime prints it as "Session: <id>")');
  const url = await healthyDaemonUrl(project);
  if (!url) throw new UsageError('no running daemon for this project (kg promises set never starts one) | fix: open a Claude Code session in this project, then run the command again');
  const id = expandSyncId(project.kgDir, a.id);
  const r = await daemonRpc(url, 'decision_set_work', { id, work: a.work }, sessionId, project) as { id: string; work: string[] };
  return setLine(a.id, id, r.work);
}

/** argv = process.argv.slice(2), so argv[0] is 'promises'. Exit 0 ok, 1 refused or failed, 2 usage. */
export async function runPromisesCli(argv: string[]): Promise<number> {
  const args = argv.slice(1);
  try {
    if (args[0] === '--help' || args[0] === '-h') { err(USAGE); return EXIT.OK; }
    if (args[0] === 'set') {
      process.stdout.write(`${await runSet(parseSetArgs(args.slice(1)), startDir())}\n`);
      return EXIT.OK;
    }
    const json = args.includes('--json');
    if (args.some(a => a !== '--json')) throw new UsageError(USAGE);
    const project = discoverProject(startDir());
    if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level | fix: kg init');
    const list = openPromises(project.kgDir);
    process.stdout.write(json ? `${JSON.stringify(list, null, 2)}\n` : formatPromises(list));
    for (const b of brokenItemFiles(project.kgDir)) err(brokenFileWarning(b));
    return EXIT.OK;
  } catch (e) {
    err(`kg promises: ${(e as Error).message}`);
    return e instanceof UsageError ? EXIT.USAGE : EXIT.NEGATIVE;
  }
}
