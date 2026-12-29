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
 * last merged commit of the branch: later than `head` when only the target was merged into it after the hand-over. `read`: the range
 * the last packet check before the merge saw, where the files the packet names are read (`readCommits`).
 */
export interface DiffHash { hash: string; short: string; empty: boolean; range: DiffRange; merged?: MergedCommits | { why: string } }

export interface MergedCommits { base: string; head: string; tip: string; read: { base: string; head: string } }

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
function mergedChange(root: string, remote: string, packet: PacketChange, targetRef: string): DiffHash & { tip: string; read: MergedCommits['read'] } | { why: string } {
  const head = packetHead(root, packet);
  const log = (...args: string[]): string[][] => gitOk(root, ['log', '--no-show-signature', '--format=%H %P', ...args]).split('\n').filter(Boolean).map(l => l.trim().split(' '));
  // the merge: the oldest commit on the target's first-parent line that holds the hand-over
  const since = new Set(log('--ancestry-path', `${head}..${targetRef}`).map(c => c[0]));
  const [, before = '', ...parents] = log('--first-parent', `${head}..${targetRef}`).filter(c => since.has(c[0])).pop() ?? [];
  const merged = parents.find(s => s === head || since.has(s)) ?? '';
  if (!merged || before === head) return { why: 'no merge commit shows which commits were merged' };
  // what came in by that merge after the hand-over, newest first
  const ref = packet.bead?.ref ?? '';
  const names = (value: string): string => (trailerNames(value, ref) ? 'this' : trailerWords(value).some(w => BEAD_WORD.test(w)) ? 'other' : 'none');
  const came = new Map(gitOk(root, ['log', '--no-show-signature', '--topo-order', '--format=%H%x09%P%x09%(trailers:key=Refs,valueonly,unfold,separator=%x20)', `${head}..${merged}`, `^${before}`]).split('\n').filter(Boolean).map(l => {
    const [sha, up, ...refs] = l.split('\t'); // a tab inside the value does not cut it
    const parents = up.split(' ');
    return [sha, { parents, bead: parents.length > 1 ? 'merge' : names(refs.join(' ')) }] as const;
  }));
  const oldestFirst = [...came.keys()].reverse();
  const bead = (c: string): string => came.get(c)!.bead;
  /** The oldest commit that holds the hand-over and all of `own`. */
  const endOf = (own: Set<string>): string => {
    const held = new Map<string, Set<string>>([[head, new Set([head])]]); // of the hand-over and `own`, those each commit holds
    for (const c of oldestFirst) held.set(c, new Set([...(own.has(c) ? [c] : []), ...came.get(c)!.parents.flatMap(p => [...(held.get(p) ?? [])])]));
    return [head, ...oldestFirst].find(c => held.get(c)!.size === own.size + 1) ?? head;
  };
  /** The lines of first parents down to `end`, each without it: the one of the merged commit and those merged in below it, newest first. */
  const linesTo = (end: string): Array<{ tip: string; above: string[] }> => [merged, ...[...came.values()].flatMap(c => c.parents.slice(1))].flatMap(tip => {
    const above: string[] = [];
    let c = tip;
    for (; c !== end && came.has(c); c = came.get(c)!.parents[0]) above.push(c);
    return c === end ? [{ tip, above }] : [];
  });
  // own commits: those that name this bead, and those without a bead's name on a line that goes on from there
  const own = new Set(oldestFirst.filter(c => bead(c) === 'this'));
  for (const c of linesTo(endOf(own)).flatMap(l => l.above)) if (bead(c) === 'none') own.add(c);
  const end = endOf(own);
  const lines = linesTo(end);
  const change = (h: string): DiffHash => diffHash(root, remote, packet.target, { base: before, head: h });
  const read = (tip: string): MergedCommits['read'] => ({ base: gitOk(root, ['merge-base', tip, before]).trim(), head: tip });
  if (own.size) {
    // with the merges standing directly on it, on whichever line: another branch may have started there and have brought this one in
    const onEnd = new Set(lines.flatMap(({ above }) => above.slice(above.map(c => bead(c) !== 'merge').lastIndexOf(true) + 1)));
    const last = oldestFirst.filter(c => onEnd.has(c)).pop() ?? end;
    return { ...change(last), tip: last, read: read(last) };
  }
  const handed = change(head);
  if (handed.hash !== packet.handed_over?.diff_hash) return { why: `the commits up to ${head.slice(0, 7)} give diff ${handed.short}, not the ${shortHash(packet.handed_over?.diff_hash ?? '')} handed over` };
  if (merged !== head && ownLines(root, handed.range) !== ownLines(root, change(merged).range)) return { why: `a merge after ${head.slice(0, 7)} brought in other lines` };
  return { ...handed, tip: lines[0].tip, read: read(lines[0].tip) };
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
  const here = headBranch(root);
  if (!d.empty && (here ? here === packet.branch : commitMergedInto(root, d.range.head, [`refs/heads/${packet.branch}`, `refs/remotes/${remote}/${packet.branch}`]))) return d;
  const m = mergedChange(root, remote, packet, d.range.targetRef);
  const range = { ...d.range, base: d.range.head };
  if ('why' in m) return { ...d, range, hash: handed, short: shortHash(handed), empty: false, merged: m };
  return { ...d, range, hash: m.hash, short: m.short, empty: m.empty, merged: { base: m.range.base, head: m.range.head, tip: m.tip, read: m.read } };
}

/** The branch the folder has checked out ('' for none), from its full ref name: `--short` says `heads/x` when a tag is named `x` too. */
export function headBranch(root: string, timeoutMs?: number): string {
  return git(root, ['symbolic-ref', '-q', 'HEAD'], timeoutMs).stdout.trim().replace(/^refs\/(heads|remotes)\//, '');
}

/** The commits a text or a record names for a change: a merged one's own, else those of the folder. */
export function changeCommits(d: DiffHash): { base: string; head: string } {
  return d.merged && !('why' in d.merged) ? d.merged : d.range;
}

/** Where the files the packet names are read (X1, X2, X4): as the last packet check before a merge read them, whatever the folder holds. */
export function readCommits(d: DiffHash): { base: string; head: string } {
  return d.merged && !('why' in d.merged) ? d.merged.read : d.range;
}

/** There is no change the code check could read; the message ends with `| fix: ...`. */
export class NothingToCheckError extends Error {}

/** The change the code check reads: the folder's own, or the merged commits. `kg change validate` and the start by `kg change gate` ask here. */
export function changeToCheck(root: string, remote: string, packet: PacketChange & { id: string }, opts: { base?: string; head?: string } = {}): DiffHash {
  const judged = packetDiffHash(root, remote, packet, opts.head);
  const d = opts.base ? diffHash(root, remote, packet.target, opts) : judged; // plain-diff-hash: --base names the start commit
  if (d.merged && 'why' in d.merged) throw new NothingToCheckError(`${packet.branch} is merged, and ${d.merged.why} | fix: in a checkout of ${packetHead(root, packet).slice(0, 7)}: kg change validate --packet ${packet.id} --base <the commit of ${packet.target} it started from>; it starts only when that gives diff ${d.short}`);
  if (judged.merged && judged.empty) throw new NothingToCheckError(`${packet.branch} is merged, and its merged commits hold no change | fix: close the bead with the owner's consent`);
  // a result for another diff than the judged one could not count, so it is refused before the run is paid
  if (judged.merged && d.hash !== judged.hash) throw new NothingToCheckError(`${packet.branch} is merged and judged by diff ${judged.short}, and ${d.range.base.slice(0, 7)}..${d.range.head.slice(0, 7)} gives ${d.empty ? 'no change' : d.short} | fix: --base <the commit the hand-over started from>; when no commit gives ${judged.short}, an older kg made it: close the bead with the owner's consent`);
  // a change that is not merged is read in its own branch: another branch's folder holds another change
  const here = headBranch(root);
  const elsewhere = !judged.merged && !!here && here !== packet.branch;
  // a branch rewritten after the hand-over and then merged: no result could count in a folder whose commit it holds, also with --base
  const noted = packet.handed_over?.head;
  const tip = `refs/heads/${packet.branch}`;
  const rewritten = !judged.merged && !!noted && !commitMergedInto(root, noted, [judged.range.targetRef]) && commitMergedInto(root, tip, [judged.range.targetRef]);
  if (rewritten && (d.empty || elsewhere || commitMergedInto(root, 'HEAD', [tip]))) throw new NothingToCheckError(`${packet.branch} was rewritten after the hand-over and then merged, so no folder holds its change${elsewhere ? `; this folder is on ${here}` : ''} | fix: close the bead with the owner's consent`);
  if (d.empty || elsewhere) {
    const gone = noted && git(root, ['rev-parse', '--verify', '-q', tip]).status !== 0;
    const why = d.empty ? `${d.range.head.slice(0, 7)} holds no change against ${d.range.targetRef}` : `this folder is on ${here}, and its change is not the one of ${packet.branch}`;
    throw new NothingToCheckError(`${why} | fix: ${gone ? `git branch ${packet.branch} ${noted}, then ` : ''}run it in a checkout of ${packet.branch}${gone ? '; it judges the change as it was handed over' : ''}`);
  }
  const { base, head } = changeCommits(d);
  // with --base the commits are the folder's, and a CI proof is still asked for the merged change
  return { ...d, ...(judged.merged ? { merged: judged.merged } : {}), range: { ...d.range, base, head } };
}

/**
 * The commit a CI proof must have tested (knowle-frcnol9 BR-1): today's head, or, once a handed-over branch is merged into its
 * target (a merge commit makes today's head another commit than the one CI ran on), the last commit of the merged change, else the
 * head `kg change export` recorded. `tested` is the commit the proof's CI run tested: the branch's last merged commit counts too.
 */
export function proofHead(root: string, packet: { branch: string; handed_over?: { head?: string } }, d: DiffHash, tested?: string): string {
  if (d.merged && !('why' in d.merged)) return tested === d.merged.tip ? tested : d.merged.head;
  const handed = packet.handed_over?.head ?? '';
  // a merged answer says it is in the target; with `--base` the range's target is that commit, which does not hold the hand-over
  return handed && (d.merged || commitMergedInto(root, handed, [d.range.targetRef])) ? handed : d.range.head;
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
