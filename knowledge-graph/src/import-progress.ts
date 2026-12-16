/**
 * "importing N of M": what a startup import tells a caller who asks while it runs (bead knowle-jbmt52z).
 * Pure helpers only: the importer reports progress (src/sync/import.ts), the daemon stores it and answers with the line
 * (src/daemon.ts), the client and `kg prime` recognise it (src/client.ts, src/cli.ts). The wording lives only here.
 */

/**
 * A startup import with at least this many chunks to compute is "long": every call answers with the line instead of
 * queueing. 20 x ~270 ms measured = ~5.4 s, inside the CLI query's 10 s budget; a shorter import is cheaper to wait for
 * than to answer (decisions 6d1f95c5 and 8cef18d4).
 */
export const LONG_IMPORT_MIN_CHUNKS = 20;

/** JSON-RPC error code of the answer a call gets while a long startup import runs. */
export const IMPORTING_ERROR_CODE = -32002;

/** One progress report of the importer. `firstVectorAt` is ms since epoch when the first counted file started. */
export interface ImportProgress {
  phase: 'importing' | 'linking';
  done: number;
  total: number;
  firstVectorAt?: number;
}

const TAIL = 'Every KG tool answers when the import is done; call again then.';
const PREFIXES = ['KG is importing ', 'KG is linking '];

export function isLongImport(total: number): boolean {
  return total >= LONG_IMPORT_MIN_CHUNKS;
}

/** True for a message built by importingLine (the client and `kg prime` use it, so the wording is read in one place). */
export function isImportingMessage(text: string): boolean {
  return PREFIXES.some((p) => text.startsWith(p));
}

export function importingLine(p: ImportProgress, now: number): string {
  if (p.phase === 'linking') return `KG is linking ${p.total} imported chunks, the last step. ${TAIL}`;
  let time = '';
  if (p.done > 0 && p.firstVectorAt !== undefined) {
    const left = ((now - p.firstVectorAt) / p.done) * (p.total - p.done) / 1000;
    time = left < 60 ? ' (under 1 min left)' : ` (about ${Math.ceil(left / 60)} min left)`;
  }
  return `KG is importing ${p.done} of ${p.total} chunks${time}. ${TAIL}`;
}

/** The line a call is answered with, or null when it queues as before (no progress, or a short import). */
export function startupAnswer(progress: ImportProgress | null | undefined, now: number): string | null {
  if (!progress || !isLongImport(progress.total)) return null;
  return importingLine(progress, now);
}
