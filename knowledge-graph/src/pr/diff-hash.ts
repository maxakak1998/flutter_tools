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

/**
 * `merged`: the packet's change is in its target, so `range` is empty: the merged commits, or why git cannot name them. `tip` is the
 * last merged commit of the branch: later than `head` when only the target was merged into it after the hand-over.
 */
export interface DiffHash { hash: string; short: string; empty: boolean; range: DiffRange; merged?: { base: string; head: string; tip: string } | { why: string } }

export function diffHash(root: string, remote: string, target: string, opts: { base?: string; head?: string } = {}): DiffHash {
  return driveSync(root, diffHashSteps(remote, target, opts));
}

/** The same hash with the caller's own asynchronous git (`run` gets each argument list, in the project folder); throws as `diffHash` does. */
export function diffHashAsync(run: (args: string[]) => Promise<GitResult>, remote: string, target: string, opts: { base?: string; head?: string } = {}): Promise<DiffHash> {
  return driveAsync(run, diffHashSteps(remote, target, opts));
}

/** A bead or step ref as the daemon mints it (`<prefix>-<7 base36>[/<packet>/<T-id>]`); `#149` or a ticket number is none. */
const BEAD_WORD = /^[a-z0-9]{1,6}-[a-z0-9]{7}(\/|$)/;

/** The words of git's parsed Refs value, without ending punctuation. */
const trailerWords = (value: string): string[] => value.split(/[\s,]+/).map(w => w.replace(/[.,;:!?]+$/, '')).filter(Boolean);

/** True when git's trailer value names the bead or one of its steps (`<ref>/...`). Rule B5 and the measure of a merged change ask here. */
export function trailerNames(value: string, ref: string): boolean {
  return trailerWords(value).some(w => w === ref || w.startsWith(`${ref}/`));
}

interface PacketChange { target: string; branch: string; bead?: { ref: string }; handed_over?: { head?: string; diff_hash?: string } }

/** The own lines of a change without the function context git prints after a hunk mark: a merge of the target can move that text. */
const ownLines = (root: string, r: DiffRange): string => normalizeDiff(rawDiff(root, r.base, r.head)).replace(/^@@.*$/gm, '@@');

/**
 * What was merged of a handed-over packet (knowle-5rcv8aq), read from git: the merge commit in the target names the commits. The
 * branch's own commits after the hand-over count; merges after it that leave the change's lines alone do not. `why`: git cannot tell.
 */
function mergedChange(root: string, remote: string, packet: PacketChange, targetRef: string): DiffHash & { tip: string } | { why: string } {
  const head = packetHead(root, packet);
  const log = (...args: string[]): string[][] => gitOk(root, ['log', '--format=%H %P', ...args]).split('\n').filter(Boolean).map(l => l.trim().split(' '));
  // the merge: the oldest commit on the target's first-parent line that holds the hand-over
  const since = new Set(log('--ancestry-path', `${head}..${targetRef}`).map(c => c[0]));
  const [, before = '', ...parents] = log('--first-parent', `${head}..${targetRef}`).filter(c => since.has(c[0])).pop() ?? [];
  const merged = parents.find(s => s === head || since.has(s)) ?? '';
  if (!merged || before === head) return { why: 'no merge commit shows which commits were merged' };
  // another branch may have started from this one: the newest commits that name only another bead are left off, down to the first own one
  const ref = packet.bead?.ref ?? '';
  const refsOf = (sha: string): string => gitOk(root, ['log', '-1', '--format=%(trailers:key=Refs,valueonly,separator=%x20)', sha]);
  const other = (sha: string): boolean => {
    const value = refsOf(sha);
    return !trailerNames(value, ref) && trailerWords(value).some(w => BEAD_WORD.test(w));
  };
  const ownAt = (line: string[][]): number => line.findIndex(c => c.length === 2 && !other(c[0]));
  // the packet's branch may have come in inside another branch, more than once: the lines from the merged commit and from each merge
  // below it, newest first, that reach down to the hand-over; the first that holds an own commit is the packet's, else the first
  const lines: Array<{ tip: string; line: string[][] }> = [];
  const beside: typeof lines = []; // lines that hold the hand-over through a merge's other parent
  let at = -1;
  for (const tip of [merged, ...log('--merges', '--topo-order', '--ancestry-path', `${head}..${merged}`).flatMap(c => c.slice(2))]) {
    const line = tip === head ? [] : log('--first-parent', `${head}..${tip}`, `^${before}`);
    if (tip !== head && line[line.length - 1]?.[1] !== head) { if (line.some(c => since.has(c[0]))) beside.push({ tip, line }); continue; }
    lines.push({ tip, line });
    if ((at = ownAt(line)) >= 0) break;
  }
  let packetLine = at >= 0 ? lines[lines.length - 1] : lines[0];
  // such a line is this branch, continued in another copy that pulled the hand-over in, or another branch: a commit that names this bead tells them apart
  const mine = at >= 0 ? undefined : beside.find(b => b.line.some(c => c.length === 2 && trailerNames(refsOf(c[0]), ref)));
  if (mine) { packetLine = mine; at = ownAt(mine.line); }
  const { tip, line } = packetLine;
  const change = (h: string): DiffHash => diffHash(root, remote, packet.target, { base: before, head: h });
  const single = line.map(c => c.length === 2);
  if (at >= 0) {
    // up to the newest own commit and the merges directly above it, and never short of the hand-over itself
    const last = line[Math.min(single.slice(0, at).lastIndexOf(true) + 1, line.map(c => since.has(c[0])).lastIndexOf(true))][0];
    return { ...change(last), tip: last };
  }
  const handed = change(head);
  if (handed.hash !== packet.handed_over?.diff_hash) return { why: `the commits up to ${head.slice(0, 7)} give diff ${handed.short}, not the ${shortHash(packet.handed_over?.diff_hash ?? '')} handed over` };
  if (merged !== head && ownLines(root, handed.range) !== ownLines(root, change(merged).range)) return { why: `a merge after ${head.slice(0, 7)} brought in other lines` };
  return { ...handed, tip };
}

/**
 * BR-1 (knowle-j74is92, knowle-e4ud9au, knowle-5rcv8aq): once the packet's branch is merged into its target the merge-base diff is
 * empty, so a measure of the plain diff would see the empty hash. A packet that was handed over is then judged by what was merged
 * (`merged`); where git cannot tell, by the hash `kg change export` recorded. A packet never handed over, or a branch not merged,
 * keeps the diff as computed. The lint and every command that measures the packet's own change call this one function.
 */
export function packetDiffHash(root: string, remote: string, packet: PacketChange, head?: string): DiffHash {
  const d = diffHash(root, remote, packet.target, { head }); // plain-diff-hash: the plain diff is what this function corrects
  const handed = packet.handed_over?.diff_hash ?? '';
  if (!handed || !commitMergedInto(root, packetHead(root, packet), [d.range.targetRef])) return d;
  // newer work of the packet is measured as it is; what any other folder holds says nothing about this packet
  const here = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim();
  if (!d.empty && (here ? here === packet.branch : commitMergedInto(root, d.range.head, [`refs/heads/${packet.branch}`, `refs/remotes/${remote}/${packet.branch}`]))) return d;
  const m = mergedChange(root, remote, packet, d.range.targetRef);
  const range = { ...d.range, base: d.range.head };
  if ('why' in m) return { ...d, range, hash: handed, short: shortHash(handed), empty: false, merged: m };
  return { ...d, range, hash: m.hash, short: m.short, empty: false, merged: { base: m.range.base, head: m.range.head, tip: m.tip } };
}

/** The commits a text or a record names for a change: a merged one's own, else those of the folder. */
export function changeCommits(d: DiffHash): { base: string; head: string } {
  return d.merged && !('why' in d.merged) ? d.merged : d.range;
}

/** There is no change the code check could read; the message ends with `| fix: ...`. */
export class NothingToCheckError extends Error {}

/** The change the code check reads: the folder's own, or the merged commits. `kg change validate` and the start by `kg change gate` ask here. */
export function changeToCheck(root: string, remote: string, packet: PacketChange & { id: string }, opts: { base?: string; head?: string } = {}): DiffHash {
  const judged = packetDiffHash(root, remote, packet, opts.head);
  const d = opts.base ? diffHash(root, remote, packet.target, opts) : judged; // plain-diff-hash: --base names the start commit
  if (d.merged && 'why' in d.merged) throw new NothingToCheckError(`${packet.branch} is merged, and ${d.merged.why} | fix: in a checkout of ${packetHead(root, packet).slice(0, 7)}: kg change validate --packet ${packet.id} --base <the commit of ${packet.target} it started from>; it starts only when that gives diff ${d.short}`);
  // a result for another diff than the judged one could not count, so it is refused before the run is paid
  if (judged.merged && d.hash !== judged.hash) throw new NothingToCheckError(`${packet.branch} is merged and judged by diff ${judged.short}, and ${d.range.base.slice(0, 7)}..${d.range.head.slice(0, 7)} gives ${d.empty ? 'no change' : d.short} | fix: --base <the commit the hand-over started from>; when no commit gives ${judged.short}, an older kg made it: close the bead with the owner's consent`);
  // a change that is not merged is read in its own branch: another branch's folder holds another change
  const here = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim();
  const elsewhere = !judged.merged && !!here && here !== packet.branch;
  if (d.empty || elsewhere) {
    const noted = packet.handed_over?.head;
    const tip = `refs/heads/${packet.branch}`;
    if (noted && commitMergedInto(root, tip, [judged.range.targetRef])) throw new NothingToCheckError(`${packet.branch} was rewritten after the hand-over and then merged, so no folder holds its change${elsewhere ? `, and this folder is on ${here}` : ''} | fix: close the bead with the owner's consent`);
    const gone = noted && git(root, ['rev-parse', '--verify', '-q', tip]).status !== 0;
    const why = d.empty ? `${d.range.head.slice(0, 7)} holds no change against ${d.range.targetRef}` : `this folder is on ${here}, and its change is not the one of ${packet.branch}`;
    throw new NothingToCheckError(`${why} | fix: ${gone ? `git branch ${packet.branch} ${noted}, then ` : ''}run it in a checkout of ${packet.branch}${gone ? '; it judges the change as it was handed over' : ''}`);
  }
  // --base names the commits the run reads; whether the packet is merged, and so which CI run counts, is the judged answer
  if (opts.base) return judged.merged ? { ...d, merged: judged.merged } : d;
  const { base, head } = changeCommits(d);
  return { ...d, range: { ...d.range, base, head } };
}

/**
 * The commit a CI proof must have tested (knowle-frcnol9 BR-1): today's head, or, once a handed-over branch is merged into its
 * target (a merge commit makes today's head another commit than the one CI ran on), the last commit of the merged change, else the
 * head `kg change export` recorded. `tested` is the commit the proof's CI run tested: the branch's last merged commit counts too.
 */
export function proofHead(root: string, packet: { branch: string; handed_over?: { head?: string } }, d: DiffHash, tested?: string): string {
  if (d.merged && !('why' in d.merged)) return tested === d.merged.tip ? tested : d.merged.head;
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
