/**
 * writeExe: write an executable test file and run it once before the caller times anything (Epic knowle-p4knd8w, AC-8).
 * Cause of the warm-up, proven (dogfood items 16 and 8, KG learning 6267d85e): on macOS the endpoint security extension
 * scans each NEW executable on its first exec, which took ~3.3 s in some runs; a test that times a call through a fake
 * `git` or `kg` then fails by chance. The warm-up pays that cost here, outside any timed call. It runs the file with
 * `--version` (a fake that logs its calls shows one extra line: callers that count calls clear their log after this).
 */
import { chmodSync, mkdirSync, writeFileSync } from 'fs';
import { dirname } from 'path';
import { spawnSync } from 'child_process';

export function writeExe(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, 0o755);
  spawnSync(path, ['--version'], { stdio: 'ignore', timeout: 20000 });
  return path;
}
