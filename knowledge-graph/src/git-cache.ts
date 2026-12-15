/**
 * A per-run cache of read-only git answers. `withGitCache(fn)` opens a scope for one command run (a lint, an evidence
 * capture, a gate, an export, a resync); inside it the same cwd + arguments start one process. The scope is an
 * AsyncLocalStorage store, so nothing is shared between runs and a commit made between two runs is seen by the second.
 * Only commands that read committed objects or config are cached; status, ls-files, check-ignore and anything that
 * writes always start a process.
 */
import { AsyncLocalStorage } from 'async_hooks';

const scope = new AsyncLocalStorage<Map<string, unknown>>();

const READ_ONLY = new Set(['rev-parse', 'show', 'merge-base', 'diff-tree', 'log', 'cat-file', 'ls-tree', 'symbolic-ref', 'config', 'remote', 'diff']);

/** The git subcommand, past leading `-C dir` / `-c k=v` options. */
function subcommand(args: string[]): { cmd: string; rest: string[] } | null {
  let i = 0;
  while (i < args.length && (args[i] === '-c' || args[i] === '-C')) i += 2;
  return i < args.length ? { cmd: args[i], rest: args.slice(i + 1) } : null;
}

export function cacheable(args: string[]): boolean {
  const s = subcommand(args);
  if (!s || !READ_ONLY.has(s.cmd)) return false;
  if (s.cmd === 'config') return !s.rest.some(a => a === '--add' || a === '--unset' || a === '--replace-all' || a === '--edit' || a === '-e') && s.rest.length === 1;
  if (s.cmd === 'remote') return s.rest[0] === 'get-url';
  if (s.cmd === 'diff') {
    // Only a diff between two named commits: a bare `diff` or `--cached` reads the work tree or the index.
    const before = s.rest.slice(0, s.rest.indexOf('--') === -1 ? undefined : s.rest.indexOf('--'));
    return !before.includes('--cached') && before.some(a => /^[0-9a-f]{40}$/.test(a) || a.includes('..'));
  }
  return true;
}

export function withGitCache<T>(fn: () => T): T {
  return scope.getStore() ? fn() : scope.run(new Map(), fn);
}

/** Forget every answer of the current scope: call it after anything outside kg (a user command) may have changed the repository. */
export function dropGitCache(): void {
  scope.getStore()?.clear();
}

export function cachedGit<T>(root: string, args: string[], timeoutMs: number | undefined, run: () => T): T {
  const store = scope.getStore();
  if (!store || timeoutMs || !cacheable(args)) return run();
  const key = `${root}\0${args.join('\0')}`;
  if (store.has(key)) return store.get(key) as T;
  const v = run();
  store.set(key, v);
  return v;
}
