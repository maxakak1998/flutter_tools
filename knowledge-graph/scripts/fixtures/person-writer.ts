/**
 * Test helper for the person-record store (Epic knowle-o8vwrgn). As a child process it plays one window of a root
 * session: it saves records through `recordPersonPrompt`, and can stop at one chosen point of its own file work so the
 * parent test can run another window in that gap. The stop is a blocking handshake over two FIFOs, never a timer.
 *   args: root tmpdir count mode startMs readyFifo goFifo
 *   mode: none | first-write | first-rename | first-delete | read-vanish (see the Output contract, choice 7)
 * Imported by a test it only exports `spawnWriter`, the parent side of the handshake.
 */
import { execFileSync, spawn } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { open } from 'fs/promises';
import { createRequire, syncBuiltinESMExports } from 'module';
import { tmpdir } from 'os';
import { basename, dirname, join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = fileURLToPath(import.meta.url);
const TSX = join(dirname(HERE), '..', '..', 'node_modules', '.bin', 'tsx');

export interface WriterResult { code: number | null; stdout: string; stderr: string }
export interface Writer {
  /** Resolves true when the child reached its stop, false when it exited first (its result then holds the reason). */
  ready(): Promise<boolean>;
  /** Lets a stopped child go on. */
  go(): Promise<void>;
  done: Promise<WriterResult>;
}

export function spawnWriter(root: string, tmp: string, count: number, mode: string, startMs: number): Writer {
  const fifoDir = mkdtempSync(join(tmpdir(), 'person-writer-'));
  const readyFifo = join(fifoDir, 'ready');
  const goFifo = join(fifoDir, 'go');
  if (mode !== 'none') execFileSync('mkfifo', [readyFifo, goFifo]);
  const child = spawn(TSX, [HERE, root, tmp, String(count), mode, String(startMs), readyFifo, goFifo], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', d => { stdout += d; });
  child.stderr.on('data', d => { stderr += d; });
  const done = new Promise<WriterResult>(res => child.on('exit', code => { rmSync(fifoDir, { recursive: true, force: true }); res({ code, stdout, stderr }); }));
  return {
    done,
    async ready() {
      const opened = open(readyFifo, 'r').then(async fh => { await fh.read(Buffer.alloc(1), 0, 1, null); await fh.close(); return true; });
      const first = await Promise.race([opened, done.then(() => false)]);
      if (!first) { // the pending read open blocks until a writer shows up: be that writer so nothing stays blocked
        await (await open(readyFifo, 'w')).close();
        await opened.catch(() => false);
      }
      return first;
    },
    async go() { const fh = await open(goFifo, 'w'); await fh.write('g'); await fh.close(); },
  };
}

async function main(): Promise<void> {
  const [, , root, tmp, countArg, mode, startArg, readyFifo, goFifo] = process.argv;
  const require = createRequire(import.meta.url);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('fs') as typeof import('fs');
  const orig = { ...fs };
  const targets: string[] = [];
  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    orig.writeFileSync(readyFifo, 'r'); // blocks until the parent reads it
    orig.readFileSync(goFifo); // blocks until the parent writes it
  };
  const mine = (p: unknown): boolean => String(p).includes('kg-person-');
  const isRecordFile = (p: unknown): boolean => /kg-person-[^/]*\.d\/\d{15}-[0-9a-f]{8}\.json$/.test(String(p));
  let vanished = false;
  fs.writeFileSync = ((p: never, ...a: never[]) => { if (mode === 'first-write' && mine(p)) stop(); return orig.writeFileSync(p, ...a); }) as typeof fs.writeFileSync;
  fs.appendFileSync = ((p: never, ...a: never[]) => { if (mode === 'first-write' && mine(p)) stop(); return orig.appendFileSync(p, ...a); }) as typeof fs.appendFileSync;
  fs.renameSync = ((from: never, to: never) => {
    if ((mode === 'first-write' || mode === 'first-rename') && mine(to)) stop();
    targets.push(basename(String(to)));
    return orig.renameSync(from, to);
  }) as typeof fs.renameSync;
  fs.unlinkSync = ((p: never) => { if (mode === 'first-delete' && mine(p)) stop(); return orig.unlinkSync(p); }) as typeof fs.unlinkSync;
  fs.readFileSync = ((p: never, ...a: never[]) => {
    if (mode === 'read-vanish' && !vanished && isRecordFile(p)) { vanished = true; orig.unlinkSync(p); }
    return orig.readFileSync(p, ...a);
  }) as typeof fs.readFileSync;
  syncBuiltinESMExports();

  const { recordPersonPrompt, readPersonPrompts } = await import('../../src/pr/person-prompt.js');
  const env = { TMPDIR: tmp } as NodeJS.ProcessEnv;
  if (mode === 'read-vanish') {
    process.stdout.write(`${JSON.stringify(readPersonPrompts(root, env))}\n`);
    return;
  }
  const start = Number(startArg);
  for (let i = 0; i < Number(countArg); i++) recordPersonPrompt(root, `rec ${start + i}`, new Date(start + i), env);
  for (const t of targets) process.stdout.write(`${t}\n`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
