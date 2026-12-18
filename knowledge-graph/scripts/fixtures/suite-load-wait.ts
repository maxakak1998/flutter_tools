#!/usr/bin/env npx tsx
/**
 * Stand-in "test file" for scripts/suite-load-run-test.ts: it ends as soon as the file named by
 * KG_SUITE_LOAD_WAIT_FILE exists. It checks once, then waits on a watch of the folder (no timer), and
 * writes `<wait file>.ready` once it is waiting, so the test knows the helper's tree is running.
 */
import { existsSync, watch, writeFileSync } from 'fs';
import { dirname } from 'path';

const waitFile = process.env.KG_SUITE_LOAD_WAIT_FILE;
if (!waitFile) {
  console.error('KG_SUITE_LOAD_WAIT_FILE is not set');
  process.exit(2);
}

function finish(): never {
  console.error('📊 Results: 1 passed, 0 failed');
  process.exit(0);
}

if (existsSync(waitFile)) finish();
const watcher = watch(dirname(waitFile), () => {
  if (existsSync(waitFile)) {
    watcher.close();
    finish();
  }
});
writeFileSync(`${waitFile}.ready`, String(process.pid));
// The file may have appeared between the first check and the watch: look once more.
if (existsSync(waitFile)) finish();
