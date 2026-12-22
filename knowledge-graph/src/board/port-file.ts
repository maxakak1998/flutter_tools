/**
 * The one file `kg board` writes: the port it keeps in `~/.knowledge-graph/board.json` (Epic knowle-i6upzvn).
 * Kept apart from `cli.ts` so the source scan of `scripts/board-reader-test.ts` can hold every other board file to "no write call".
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs';
import { dirname } from 'path';

/** The port the last board kept, from `<home>/.knowledge-graph/board.json` (`{"port": N}`); null for a missing, unreadable or invalid file. */
export function savedPort(file: string): number | null {
  try {
    const port = (JSON.parse(readFileSync(file, 'utf-8')) as { port?: unknown }).port;
    return typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
  } catch { return null; }
}

/** Keep the port for the next start: a temp file in the same folder, renamed over board.json. A failure is one stderr line; the board serves anyway. */
export function keepPort(file: string, port: number): void {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(tmp, `${JSON.stringify({ port })}\n`);
    renameSync(tmp, file);
  } catch (e) {
    try { rmSync(tmp, { force: true }); } catch { /* nothing to clean */ }
    console.error(`kg board: cannot keep the port in ${file}: ${(e as Error).message}`);
  }
}
