/**
 * A child process for the signal tests: it calls runValidate itself (the real code path, real signal handlers) with the
 * test seam `copyHooks.beforeFile` set from the environment, which the command line never offers (R-25). Exit code = the run's.
 *   HARNESS_ROOT, HARNESS_USER_FILE   where to validate
 *   HARNESS_COPY_DELAY_MS             wait this long before each file of the copy
 *   HARNESS_EARLY                     run the early read
 */
import { runValidate } from '../../src/pr/validate.js';

const delay = Number(process.env.HARNESS_COPY_DELAY_MS ?? 0);
const r = await runValidate({
  root: process.env.HARNESS_ROOT as string, sessionId: '', userFile: process.env.HARNESS_USER_FILE as string, env: process.env, early: !!process.env.HARNESS_EARLY,
  copyHooks: delay ? { beforeFile: () => new Promise<void>(res => setTimeout(res, delay)) } : undefined,
});
for (const l of r.lines) console.log(l);
process.exit(r.exitCode);
