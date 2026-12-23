/**
 * Hashing for the PR flow (spec 7.4, 7.5): canonical JSON, the diff hash, the dirty
 * check and the changed paths. Every git command runs with `-C <project root>`, so
 * pathspecs are relative to the project; the KG data paths are left out everywhere.
 */
import { createHash } from 'crypto';
import { spawnSync } from 'child_process';
import { gitBin } from '../git-bin.js';
import { cachedGit } from '../git-cache.js';

export const KG_DATA_PATHS = ['.knowledge-graph/sync', '.knowledge-graph/attachments', '.knowledge-graph/reports', '.knowledge-graph/packets', '.knowledge-graph/state'];
export const KG_DATA_EXCLUDES = KG_DATA_PATHS.map(p => `:(exclude)${p}`);

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Keys sorted at every level (code-unit order; keys are ASCII), no whitespace, JSON.stringify escapes. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter(k => obj[k] !== undefined).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function shortHash(hash: string): string {
  return hash.replace(/^sha256:/, '').slice(0, 12);
}

export interface GitResult { status: number; stdout: string; stderr: string }

export function git(root: string, args: string[], timeoutMs?: number): GitResult {
  return cachedGit(root, args, timeoutMs, () => {
    const r = spawnSync(gitBin(), ['-C', root, ...args], { encoding: 'utf-8', maxBuffer: 512 * 1024 * 1024, ...(timeoutMs ? { timeout: timeoutMs } : {}) });
    return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  });
}

export function gitOk(root: string, args: string[]): string {
  const r = git(root, args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

/** Spec 7.5 step 2: drop index lines (a binary pair becomes `binary <new blob>`), drop the line numbers of every hunk header and keep its function context. */
export function normalizeDiff(raw: string): string {
  const lines = raw.split('\n');
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('index ')) {
      if ((lines[i + 1] ?? '').startsWith('Binary files')) {
        const m = /^index [0-9a-f]+\.\.([0-9a-f]+)/.exec(line);
        kept.push(`binary ${m ? m[1] : ''}`);
        i++;
      }
      continue;
    }
    // Keep where the lines sit (the function context git prints after the second @@), drop the line numbers.
    const hunk = /^@@ -\d[^@]*@@(.*)$/.exec(line);
    if (hunk) { kept.push(`@@${hunk[1]}`); continue; }
    kept.push(line);
  }
  return kept.join('\n');
}

export interface DiffRange { targetRef: string; base: string; head: string }

/**
 * The git steps of the diff hash, written once for two drivers (Epic knowle-g6sa315): a generator yields each git argument
 * list and receives its result. `diffHash` drives it with the synchronous `git()`; `diffHashAsync` with a caller's own
 * asynchronous runner (the board's budgeted, killable git). Same steps, same order, same errors.
 */
type Steps<T> = Generator<string[], T, GitResult>;

function* mustSteps(args: string[]): Steps<string> {
  const r: GitResult = yield args;
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

/**
 * The ref a change is measured against when `--base` is not given (stacked target, BR-7). The local `<target>` when it
 * exists and `<remote>/<target>` is its proper ancestor or does not exist (a branch stacked on an unpushed local branch);
 * otherwise `<remote>/<target>`: no local branch, a stale local branch, or local and remote diverged.
 */
function* defaultTargetSteps(remote: string, target: string): Steps<string> {
  const remoteRef = `${remote}/${target}`;
  const verify = (ref: string): string[] => ['rev-parse', '--verify', '-q', `${ref}^{commit}`];
  const has = function* (ref: string): Steps<boolean> { const r: GitResult = yield verify(ref); return r.status === 0; };
  const sha = function* (ref: string): Steps<string> { const r: GitResult = yield verify(ref); return r.stdout.trim(); };
  if (!(yield* has(`refs/heads/${target}`))) return remoteRef;
  if (!(yield* has(`refs/remotes/${remoteRef}`))) return target;
  // The same commit: keep the remote ref, as today. Strictly ahead (the remote is a proper ancestor): the local branch.
  if ((yield* sha(`refs/heads/${target}`)) === (yield* sha(`refs/remotes/${remoteRef}`))) return remoteRef;
  const r: GitResult = yield ['merge-base', '--is-ancestor', `refs/remotes/${remoteRef}`, `refs/heads/${target}`];
  return r.status === 0 ? target : remoteRef;
}

/** T = `opts.base`, else the target ref (see defaultTargetSteps); H = `opts.head` or HEAD; B = merge-base(H, T). */
function* rangeSteps(remote: string, target: string, opts: { base?: string; head?: string }): Steps<DiffRange> {
  const targetRef = opts.base ?? (yield* defaultTargetSteps(remote, target));
  const head = (yield* mustSteps(['rev-parse', '--verify', `${opts.head ?? 'HEAD'}^{commit}`])).trim();
  const base = (yield* mustSteps(['merge-base', head, targetRef])).trim();
  return { targetRef, base, head };
}

const rawDiffArgs = (base: string, head: string): string[] => ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames',
  '--diff-algorithm=myers', '--unified=0', '--full-index', '--src-prefix=a/', '--dst-prefix=b/', '--no-relative', '--inter-hunk-context=0', '-O/dev/null', base, head, '--', '.', ...KG_DATA_EXCLUDES];

function* diffHashSteps(remote: string, target: string, opts: { base?: string; head?: string }): Steps<DiffHash> {
  const range = yield* rangeSteps(remote, target, opts);
  const text = normalizeDiff(yield* mustSteps(rawDiffArgs(range.base, range.head)));
  const hash = `sha256:${sha256Hex(text)}`;
  return { hash, short: shortHash(hash), empty: text.length === 0, range };
}

function driveSync<T>(root: string, steps: Steps<T>): T {
  let r = steps.next();
  while (!r.done) r = steps.next(git(root, r.value));
  return r.value;
}

async function driveAsync<T>(run: (args: string[]) => Promise<GitResult>, steps: Steps<T>): Promise<T> {
  let r = steps.next();
  while (!r.done) r = steps.next(await run(r.value));
  return r.value;
}

export function diffRange(root: string, remote: string, target: string, opts: { base?: string; head?: string } = {}): DiffRange {
  return driveSync(root, rangeSteps(remote, target, opts));
}

/**
 * True when `commit` is an ancestor of one of `refs` (the change was merged or fast-forwarded). The commit is the head
 * recorded at hand-over, else the tip of the local branch; a branch deleted after the merge is judged from the record.
 */
export function commitMergedInto(root: string, commit: string, refs: string[]): boolean {
  if (!commit) return false;
  const sha = git(root, ['rev-parse', '--verify', '-q', `${commit}^{commit}`]);
  if (sha.status !== 0) return false;
  return refs.some(ref => git(root, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]).status === 0
    && git(root, ['merge-base', '--is-ancestor', sha.stdout.trim(), ref]).status === 0);
}

/** The commit that stands for a packet's change: the head `kg pr export` recorded, else the local branch tip ('' if neither). */
export function packetHead(root: string, packet: { branch: string; handed_over?: { head?: string } }): string {
  return packet.handed_over?.head || git(root, ['rev-parse', '--verify', '-q', `refs/heads/${packet.branch}^{commit}`]).stdout.trim();
}

export function rawDiff(root: string, base: string, head: string): string {
  return gitOk(root, rawDiffArgs(base, head));
}

export interface DiffHash { hash: string; short: string; empty: boolean; range: DiffRange }

export function diffHash(root: string, remote: string, target: string, opts: { base?: string; head?: string } = {}): DiffHash {
  return driveSync(root, diffHashSteps(remote, target, opts));
}

/** The same hash with the caller's own asynchronous git (`run` gets each argument list, in the project folder); throws as `diffHash` does. */
export function diffHashAsync(run: (args: string[]) => Promise<GitResult>, remote: string, target: string, opts: { base?: string; head?: string } = {}): Promise<DiffHash> {
  return driveAsync(run, diffHashSteps(remote, target, opts));
}

/**
 * BR-1 (knowle-j74is92, knowle-e4ud9au): once the packet's branch is merged into its target the merge-base diff is empty, so a
 * measure of the plain diff would see the empty hash. A packet that was handed over is then judged against the hash `kg change
 * export` recorded; a packet never handed over, or a branch not merged, keeps the diff as computed. The lint and every command
 * that measures the packet's own change call this one function.
 */
export function packetDiffHash(root: string, remote: string, packet: { target: string; branch: string; handed_over?: { head?: string; diff_hash?: string } }): DiffHash {
  const d = diffHash(root, remote, packet.target); // plain-diff-hash: the plain diff is what this function corrects
  const handed = packet.handed_over?.diff_hash ?? '';
  if (!d.empty || !handed || !commitMergedInto(root, packetHead(root, packet), [d.range.targetRef])) return d;
  return { ...d, hash: handed, short: shortHash(handed), empty: false };
}

/**
 * The commit a CI proof must have tested (knowle-frcnol9 BR-1): today's head, or, once a handed-over branch is merged into its
 * target (a merge commit makes today's head another commit than the one CI ran on), the head `kg change export` recorded.
 */
export function proofHead(root: string, packet: { branch: string; handed_over?: { head?: string } }, d: DiffHash): string {
  const handed = packet.handed_over?.head ?? '';
  return handed && commitMergedInto(root, handed, [d.range.targetRef]) ? handed : d.range.head;
}

/** Files the KG itself rewrites while it runs (kg_format raise, artifact versions); never a reason for a dirty tree. */
export const KG_OWNED_FILES = ['.knowledge-graph/config.json', '.knowledge-graph/installed.json'];

/** Spec 9.2 step 1: tracked changes or untracked non-ignored files outside the KG data paths and the KG-owned files. */
export function isDirty(root: string): boolean {
  const owned = KG_OWNED_FILES.map(p => `:(exclude)${p}`);
  return gitOk(root, ['status', '--porcelain', '--untracked-files=all', '--', '.', ...KG_DATA_EXCLUDES, ...owned]).trim().length > 0;
}

/** Paths changed between base and head, relative to the project root, KG data paths left out. */
export function changedPaths(root: string, base: string, head: string): string[] {
  return gitOk(root, ['-c', 'core.quotepath=off', 'diff', '--name-only', '--relative', '--no-renames', base, head, '--', '.', ...KG_DATA_EXCLUDES])
    .split('\n').filter(Boolean);
}
