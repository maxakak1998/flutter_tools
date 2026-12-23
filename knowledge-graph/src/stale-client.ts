/**
 * Stale client notice (bead knowle-jaeb8hr). `install.sh` replaces the installed KG under a running session, but the
 * session's client (`kg serve`) keeps the code it started with. The client keeps the build id it started on; each tool
 * result re-reads the installed id (a file read: no daemon call, no network) and, when it differs, carries one line
 * telling the person to restart. Nothing here throws.
 */
import { installRecordPath, readInstallSource } from './install-source.js';
import { RELAY_PROTOCOL } from './mcp-relay.js';

/** The id of the build the record at `path` describes, or null when it is missing, unreadable or holds no commit. */
export function buildId(path: string = installRecordPath()): string | null {
  const src = readInstallSource(path);
  if (!src || !src.commit) return null;
  // A dirty local install can change code without changing the commit: its install time makes it a new build.
  return src.form === 'local' && src.dirty && src.installed_at ? `${src.commit}+${src.installed_at}` : src.commit;
}

const short = (id: string): string => id.slice(0, 7);

export interface StaleNotice {
  /** The notice for the installed build, once per build; null when there is nothing to say. */
  next(): string | null;
  /** The client's own build and the installed one when they differ (the installed id is re-read on each call); else null. */
  builds(): { own: string; installed: string } | null;
}

/** Call at client start: it keeps the id the client runs on. */
export function createStaleNotice(path?: string): StaleNotice {
  const own = buildId(path);
  let shown: string | null = null;
  return {
    next() {
      if (!own) return null;
      const installed = buildId(path);
      if (!installed || installed === own || installed === shown) return null;
      shown = installed;
      return `kg client is older than the installed kg (client ${short(own)}, installed ${short(installed)}): call again; the next KG call starts the installed kg`;
    },
    builds() {
      if (!own) return null;
      const installed = buildId(path);
      return installed && installed !== own ? { own, installed } : null;
    },
  };
}

/**
 * Knowle-sihi315 (BR-1, BR-2): a stale client must not run the close check, because that check reads template files the
 * installed kg has replaced and would judge a packet with mixed code. The line when `builds` is not null and the call
 * closes a bead (`issue_close`, or `issue_update` whose status is `closed`); else null.
 */
export function staleCloseRefusal(builds: { own: string; installed: string } | null, tool: string, params: Record<string, unknown>): string | null {
  if (!builds) return null;
  const closes = tool === 'issue_close' || (tool === 'issue_update' && params.status === 'closed');
  if (!closes) return null;
  return `Cannot close ${String(params.issue_ref)} in this session: its kg client (${short(builds.own)}) is not the installed kg (${short(builds.installed)}), so the close check would mix its code with the installed files | fix: call again; the next KG call starts the installed kg`;
}

/** The result with the notice line added as one more text block; the result itself is untouched. */
export function withNotice<R extends { content: Array<{ type: 'text'; text: string }> }>(result: R, line: string | null): R {
  return line ? { ...result, content: [...result.content, { type: 'text' as const, text: line }] } : result;
}

/** Knowle-8w8nntq: the line for a server part whose relay (`protocol`) is older than this build's; null when current or unknown. */
export function relayProtocolLine(protocol: number | null): string | null {
  if (protocol === null || protocol >= RELAY_PROTOCOL) return null;
  return `this session's kg relay (protocol ${protocol}) is older than the installed kg (protocol ${RELAY_PROTOCOL}): run /mcp and reconnect knowledge-graph`;
}
