/**
 * `kg board [--port N]` (Epic knowle-79m9b55): serve the board on 127.0.0.1 until SIGINT or SIGTERM.
 * Early command: no project, no daemon, any folder; HOME decides the project list at call time.
 * The port: the last one used is kept in `~/.knowledge-graph/board.json`, so a restarted board comes back at the address an open tab polls.
 * Resolves with an exit code when the command ends at once (bad usage, port in use), or with null while it serves
 * (the signal handler exits the process itself, exit 0).
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { dirname, join } from 'path';
import { startBoard } from './server.js';

const USAGE = 'usage: kg board [--port N]   (N: an integer from 1 to 65535)';

/** The port the last board kept, from `<home>/.knowledge-graph/board.json` (`{"port": N}`); null for a missing, unreadable or invalid file. */
function savedPort(file: string): number | null {
  try {
    const port = (JSON.parse(readFileSync(file, 'utf-8')) as { port?: unknown }).port;
    return typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
  } catch { return null; }
}

/** Keep the port for the next start: a temp file in the same folder, renamed over board.json. A failure is one stderr line; the board serves anyway. */
function keepPort(file: string, port: number): void {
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

export async function runBoardCli(argv: string[]): Promise<number | null> {
  const args = argv.slice(1);
  let port = 0;
  let asked = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '--port' || i + 1 >= args.length) { console.error(USAGE); return 2; }
    const v = args[++i];
    if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > 65535) { console.error(USAGE); return 2; }
    port = Number(v);
    asked = true;
  }
  const file = join(homedir(), '.knowledge-graph', 'board.json');
  const last = asked ? null : savedPort(file);
  const inUse = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'EADDRINUSE';
  let board;
  let keep = true;
  try {
    try { board = await startBoard({ port: last ?? port }); }
    catch (e) {
      // the remembered port is taken (usually by the user's own other board): another port for this one, the file stays
      if (last === null || !inUse(e)) throw e;
      console.error(`kg board: port ${last} (last used) is in use: this board uses another one`);
      keep = false;
      board = await startBoard({ port: 0 });
    }
  } catch (e) {
    if (inUse(e)) { console.error(`kg board: port ${port} is in use | fix: pick another with --port, or leave --port out`); return 2; }
    if (/^cannot read the page /.test((e as Error).message)) { console.error(`kg board: ${(e as Error).message}`); return 1; }
    throw e;
  }
  if (keep && board.port !== last) keepPort(file, board.port);
  // The handlers come before the address line: whoever reads the line may signal at once, and a signal that finds no handler kills the process (exit null, not 0).
  const stop = (): void => { board.close().then(() => process.exit(0), () => process.exit(0)); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  console.log(`kg board: http://127.0.0.1:${board.port}/#token=${board.token}`);
  return null;
}
