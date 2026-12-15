/**
 * Stale client notice (bead knowle-jaeb8hr). `install.sh` replaces the installed KG under a running session, but the
 * session's client (`kg serve`) keeps the code it started with. The client keeps the build id it started on; each tool
 * result re-reads the installed id (a file read: no daemon call, no network) and, when it differs, carries one line
 * telling the person to restart. Nothing here throws.
 */
import { installSourcePath, readInstallSource } from './install-source.js';

/** The id of the build the record at `path` describes, or null when it is missing, unreadable or holds no commit. */
export function buildId(path: string = installSourcePath()): string | null {
  const src = readInstallSource(path);
  if (!src || !src.commit) return null;
  // A dirty local install can change code without changing the commit: its install time makes it a new build.
  return src.form === 'local' && src.dirty && src.installed_at ? `${src.commit}+${src.installed_at}` : src.commit;
}

const short = (id: string): string => id.slice(0, 7);

export interface StaleNotice {
  /** The notice for the installed build, once per build; null when there is nothing to say. */
  next(): string | null;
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
      return `kg client is older than the installed kg (client ${short(own)}, installed ${short(installed)}): restart Claude Code to use the installed kg.`;
    },
  };
}

/** The result with the notice line added as one more text block; the result itself is untouched. */
export function withNotice<R extends { content: Array<{ type: 'text'; text: string }> }>(result: R, line: string | null): R {
  return line ? { ...result, content: [...result.content, { type: 'text' as const, text: line }] } : result;
}
