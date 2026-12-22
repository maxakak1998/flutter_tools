/**
 * `kg board [--port N]` (Epic knowle-79m9b55): serve the board on 127.0.0.1 until SIGINT or SIGTERM.
 * Early command: no project, no daemon, any folder; HOME decides the project list at call time.
 * The port: the last one used is kept in `~/.knowledge-graph/board.json`, so a restarted board comes back at the address an open tab polls.
 * Resolves with an exit code when the command ends at once (bad usage, port in use), or with null while it serves
 * (the signal handler exits the process itself, exit 0).
 */
import { homedir } from 'os';
import { join } from 'path';
import { keepPort, savedPort } from './port-file.js';
import { startBoard } from './server.js';

const USAGE = 'usage: kg board [--port N]   (N: an integer from 1 to 65535)';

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
