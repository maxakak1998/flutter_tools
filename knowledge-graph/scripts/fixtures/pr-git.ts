/**
 * Scratch git repositories for the PR-flow tests: a bare `origin` and a work tree on
 * `main` with one pushed commit. Identity, hooks and signing are pinned so the
 * machine's git config cannot change a result.
 */
import { appendFileSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';

export const GIT_ENV = {
  GIT_AUTHOR_NAME: 'KG Test', GIT_AUTHOR_EMAIL: 'kg@test.local',
  GIT_COMMITTER_NAME: 'KG Test', GIT_COMMITTER_EMAIL: 'kg@test.local',
  GIT_CONFIG_NOSYSTEM: '1',
};

export function gitc(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], {
    cwd, env: { ...process.env, ...GIT_ENV }, encoding: 'utf-8',
  });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${r.stderr}`);
  return (r.stdout ?? '').trim();
}

export function commitAll(root: string, message: string): string {
  gitc(root, 'add', '-A');
  gitc(root, 'commit', '-q', '-m', message);
  return gitc(root, 'rev-parse', 'HEAD');
}

export interface ScratchRepo { tmp: string; root: string; origin: string; cleanup(): void }

export function makeRepo(prefix = 'kg-pr-'): ScratchRepo {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const origin = join(tmp, 'origin.git');
  const root = join(tmp, 'work');
  gitc(tmp, 'init', '-q', '--bare', origin);
  gitc(tmp, 'init', '-q', root);
  gitc(root, 'remote', 'add', 'origin', origin);
  // the ignore lines of `kg init` (ensureGitignoreEntries) for the daemon's files, so `git add -A` never takes a running daemon's
  // temporary files; in .git/info/exclude, so no tracked file of the fixture changes
  appendFileSync(join(root, '.git', 'info', 'exclude'), '**/.knowledge-graph/data/\n**/.knowledge-graph/logs/\n**/.knowledge-graph/daemon.*\n**/.knowledge-graph/sync/**/.write-*.tmp\n');
  writeFileSync(join(root, 'README.md'), 'scratch\n');
  commitAll(root, 'init');
  gitc(root, 'push', '-q', '-u', 'origin', 'main');
  return { tmp, root, origin, cleanup: () => rmSync(tmp, { recursive: true, force: true }) };
}

/** Lines `line 1` .. `line n`, newline-terminated; `edit` replaces chosen lines. */
export function numbered(n: number, edit: Record<number, string> = {}): string {
  return Array.from({ length: n }, (_, i) => edit[i + 1] ?? `line ${i + 1}`).join('\n') + '\n';
}
