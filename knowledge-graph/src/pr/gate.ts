/**
 * The local completeness gate (spec 9.4): `kg pr gate`. S0 (the branch has a packet), lint
 * --complete in the packet's mode, V1-V3 when the team
 * requires Validation (task B5), and the hook's decision (task B7). No model, no host, no daemon.
 */
import { existsSync, readFileSync, realpathSync } from 'fs';
import { withGitCache } from '../git-cache.js';
import { join, relative, resolve, isAbsolute, dirname } from 'path';
import { artifactsDir, readArtifactList } from '../artifacts.js';
import { diffHash, packetDiffHash, sha256Hex, git, KG_DATA_PATHS, type DiffHash } from './diff-hash.js';
import { formatViolation, runLint, fullTemplateCheck, checkStructure, projectRefPrefix, idKindsOf, checkPlaceholders, placeholderSource, type Violation } from './lint.js';
import { openPacket, OpenError, currentBranch, findPacket, isTargetBranch, updatePacket, PacketLookupError, type Opened, type PacketJson } from './packet-store.js';
import { getSetting, loadSettings, projectSettingsRoots, SettingsError, type LoadedSettings } from './settings.js';
import { discoverProject, type ProjectInfo } from '../project.js';
import { readCheckoutFiles } from '../edit-folder.js';
import { readings, answerAddressRefusal, type Analysis, type CommitInfo, type HookAction, unclearProject } from './hook-commands.js';
import { repoPath, resolveFolder, folderTold, asJudged, parseChangeRef, lookupChange, withBranchCheckout, type FolderTarget } from './gate-target.js';
import { appendActivity } from '../activity-log.js';
import { fileDeclaring } from './templates.js';
import { BYPASS_PREFIX } from './evidence.js';
import { folderOfBranch } from '../close-gate.js';
import { defaultOwnPackageDir, ownCommit, qualify } from '../build-stamp.js';
import { blockIds, noAnswerText, recordLift, runChild, short7, splitLines } from '../newer-build.js';
import { readBead } from './bead.js';
import { accountChanged } from './pr-body.js';
import { flowRequired, FLOW_MISSING_LINE } from './setup.js';
import { packetHash, short, rulesV, rulesAgentReview, modelFamily } from './validation-rules.js';
export { packetHash, rulesV, rulesAgentReview, modelFamily, repoPath };
import { currentRecord, currentEpicRecord, staleReviewLine, REVIEW_FIX } from './agent-review.js';
import { epicText } from './render.js';
import { approvalCheck, approvalLine, approvalWho } from '../approvals/check.js';
import { epicSubject, handoverSubject, outputSubject } from '../approvals/subject.js';
import type { ApprovalPoint } from './config.js';
import { noDeadlineFromEnv } from '../consult-push.js';

export interface GateOptions { root: string; packetId?: string; branch?: string; sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv; /** `kg pr export` asks for the review only after it (Epic knowle-0579qjm): leave U1 and U2 out. */ skipReview?: boolean }

export interface GateRun {
  exitCode: number;
  violations: Violation[];
  /** One line per problem, with `slot N` for the slot rules, ending with the fix. */
  lines: string[];
  info: string[];
  opened: Opened | null;
  diff: DiffHash | null;
}

/** The gate's form of a violation: `slot N` for P1 and the bead rules; the evidence slot's own P1 fix. */
export function gateLine(v: Violation, o: Opened): string {
  const ev = fileDeclaring(o.set, 'evidence_table');
  let x = v;
  if (v.rule === 'P1' && ev && v.file === `${ev}.md`) x = { ...v, fix: 'kg change evidence run --row <EV id> -- <test command>, then kg change evidence sync' };
  let n = 0;
  if (v.rule === 'P1') n = o.modeFiles.findIndex(f => `${f}.md` === v.file) + 1;
  else if (/^B[1-4]$/.test(v.rule)) n = o.modeFiles.indexOf(o.set.set.bead) + 1;
  const line = formatViolation(x);
  return n > 0 ? line.replace(`${v.rule} `, `${v.rule} slot ${n} `) : line;
}

/** U1, U2 (Epic knowle-0579qjm, BR-4): an urgent packet merges only after the person's one review of this packet and this diff. */
export function rulesU(o: Opened, diff: DiffHash | null, beadSha: string | null): Violation[] {
  if (!o.packet.urgent) return [];
  // board-approvals BR-3: an approved hand-over record for this exact change stands in for the person's review
  if (approvalCheck(o.project.kgDir, 'handover', o.packet.id, handoverHash(o, diff, beadSha)).status === 'pass') return [];
  const fix = 'show the person the hand-over message, then kg change review --person after their reply';
  const rv = o.packet.review;
  if (!rv) return [{ rule: 'U1', file: 'packet', reason: 'urgent: the one review before merge by the person is not recorded', fix }];
  const ph = packetHash(o, beadSha);
  const dh = diff?.hash ?? '';
  if (rv.packet_hash !== ph || rv.diff_hash !== dh) return [{ rule: 'U2', file: 'packet', reason: `the person reviewed diff ${short(rv.diff_hash)} / packet ${short(rv.packet_hash)}, the change is now ${short(dh)} / ${short(ph)}`, fix: `kg change export again, then ${fix}` }];
  return [];
}

/** The hash a hand-over approval is answered for: the packet and the diff as they stand. */
function handoverHash(o: Opened, diff: DiffHash | null, beadSha: string | null): string {
  return handoverSubject(packetHash(o, beadSha), diff?.hash ?? '').hash;
}

/** A1 (missing or pending), A2 (answered for another version), A3 (rejected): an owner hand-over needs an approved record of this change. An urgent packet is covered by U1 and U2. */
export function rulesA(o: Opened, diff: DiffHash | null, beadSha: string | null): Violation[] {
  if (o.packet.urgent || approvalWho(o.settings, 'handover') !== 'owner') return [];
  const c = approvalCheck(o.project.kgDir, 'handover', o.packet.id, handoverHash(o, diff, beadSha));
  const line = approvalLine('handover', c);
  if (!line) return [];
  const [reason, fix] = line.split(' | fix: ');
  const rule = c.status === 'rejected' ? 'A3' : c.status === 'stale' ? 'A2' : 'A1';
  return [{ rule, file: 'packet', reason, fix }];
}

export function runGate(go: GateOptions): Promise<GateRun> {
  return withGitCache(() => runGateRun(go));
}

async function runGateRun(go: GateOptions): Promise<GateRun> {
  let o: Opened;
  try {
    o = await openPacket({ root: go.root, packetId: go.packetId, branch: go.branch, sessionId: go.sessionId, userFile: go.userFile, env: go.env, check: fullTemplateCheck });
  } catch (e) {
    if (e instanceof OpenError && e.lookup === 'none') {
      const [reason, fix] = e.message.split(' | fix: ');
      const v: Violation = { rule: 'S0', file: 'packet', reason, fix: fix ?? 'kg change new <slug> --bead <ref>' };
      return { exitCode: 1, violations: [v], lines: [formatViolation(v)], info: e.notes, opened: null, diff: null };
    }
    if (e instanceof OpenError) return { exitCode: e.exitCode, violations: [], lines: e.lines, info: e.notes, opened: null, diff: null };
    throw e;
  }
  const lint = await runLint({ root: go.root, packetId: o.packet.id, complete: true, sessionId: go.sessionId, userFile: go.userFile, env: go.env });
  if (lint.exitCode === 2 || lint.exitCode === 4) return { exitCode: lint.exitCode, violations: lint.violations, lines: lint.lines, info: lint.info, opened: o, diff: null };
  let diff: DiffHash | null = null;
  try { diff = packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet); } catch { /* lint reported X0 */ }
  const v: Violation[] = [...lint.violations];
  const beadSha = (await readBead(o.project, o.packet.bead.ref, go.sessionId)).bead?.contentSha256 ?? null;
  // an autonomy packet's V1 to V5 come from `kg pr lint --complete` (one implementation, validation-rules.ts); the setting-driven V1 to V3 are added here
  if (o.packet.review_mode !== 'agent') v.push(...rulesV(o, diff, beadSha));
  if (!go.skipReview) v.push(...rulesU(o, diff, beadSha), ...rulesA(o, diff, beadSha));
  const info = !go.skipReview && accountChanged(o) ? [...lint.info, `info: ${o.set.set.account}.md changed after the last export; the next kg change export writes it into the description`] : lint.info;
  return { exitCode: v.length ? 1 : 0, violations: v, lines: v.map(x => gateLine(x, o)), info, opened: o, diff };
}

/** `sessionDir`: the folder the agent's session was started in (CLAUDE_PROJECT_DIR), when the harness says one. */
export interface HookInput { command: string; cwd: string; sessionId?: string; sessionDir?: string }
export interface HookResult { code: 0 | 2; lines: string[] }
type Outcome = { kind: 'open'; line: string } | { kind: 'block'; lines: string[]; branch?: string };

const NOT_GATED = 'kg-pr-gate: not gated: ';
const NO_END_LINE = 'kg-pr-gate: kg cannot tell where the text behind << ends, and what follows may push, commit, or open, update or merge a change | fix: write the end mark on a line of its own, or run that command in a call of its own';

/** A change of a packet's ready record that a command line makes: a `mark-draft` withdraws it, a mark-ready writes it. Applied by hookDecision, in the order of the commands, once nothing in the line is blocked. */
type RecordEdit =
  | { kind: 'withdraw'; at: number; kgDir: string; dir: string; id: string; command: string }
  | { kind: 'ready'; at: number; kgDir: string; dir: string; id: string; diffHash: string; packetHash: string };

/** One thing a skip stores: a packet's record or a line of the activity log; equal keys are the same thing. */
interface SkipRecord { key: string; write: () => void }

/**
 * The ready records of the two readings of a line: per packet those of ONE reading, never a mix. The second reading's; the first's
 * where the second has none for that packet, or where the first ends with `ready` and the second does not.
 */
function editsOfOne([first = [], second = []]: RecordEdit[][]): RecordEdit[] {
  return [...new Set([...first, ...second].map(e => e.dir))].flatMap(dir => {
    const of = (list: RecordEdit[]): RecordEdit[] => list.filter(e => e.dir === dir).sort((x, y) => x.at - y.at);
    const one = of(first), two = of(second);
    return !two.length || (one.at(-1)?.kind === 'ready' && two.at(-1)!.kind !== 'ready') ? one : two;
  });
}

/** The draft route an S3 block line ends with: the mark-draft command for the recorded change, joined to the push by `&&`. */
function draftRoute(changeUrl: string): string {
  const n = parseChangeRef(changeUrl)?.number ?? '<n>';
  return changeUrl.includes('/-/merge_requests/') ? `glab mr update ${n} --draft && git push` : `gh pr ready --undo ${n} && git push`;
}

/** The host command's name, for the S3 line. */
function hostTool(changeUrl: string): string { return changeUrl.includes('/-/merge_requests/') ? 'glab' : 'gh'; }

/** The command that marks the recorded change ready again, named in the S3 line. */
function markReadyCommand(changeUrl: string): string {
  const n = parseChangeRef(changeUrl)?.number ?? '<n>';
  return changeUrl.includes('/-/merge_requests/') ? `glab mr update ${n} --ready` : `gh pr ready ${n}`;
}

/** The branches an action is about, with the commit each push sends. */
function targetsOf(a: HookAction, current: string | null): { branch: string; src: string }[] {
  if (a.kind !== 'push') return [{ branch: a.branch ?? current ?? '', src: 'HEAD' }];
  if (a.refspecs.length === 0) return current ? [{ branch: current, src: 'HEAD' }] : [];
  return a.refspecs.map(r => ({ branch: r.dst === 'HEAD' ? current ?? '' : r.dst, src: r.src || 'HEAD' }));
}

/**
 * The paths a `git commit` would record, relative to the repository top: the staged paths; with -a also the tracked
 * modified ones; with pathspecs only those (unless -i); with --amend also the paths of HEAD. After a `git add`, `rm`,
 * `mv`, `apply`, `stash` or `checkout` earlier on the same line (H2) the index is not final yet: the work tree against
 * HEAD plus the untracked files that are not ignored, limited to the add's own pathspecs when it named some.
 * null = git failed.
 */
function commitPaths(cwd: string, c: CommitInfo): string[] | null {
  const out = new Set<string>();
  const run = (args: string[]): boolean => {
    const r = git(cwd, args);
    if (r.status !== 0) return false;
    for (const p of r.stdout.split('\0')) if (p) out.add(p);
    return true;
  };
  const diff = (...a: string[]) => ['diff', '--no-renames', '--name-only', '-z', ...a];
  const untracked = (specs: string[]) => ['ls-files', '--others', '--exclude-standard', '--full-name', '-z', ...(specs.length ? ['--', ...specs] : [])];
  if (c.after) {
    const specs = c.paths.length ? c.paths : c.addSpecs ?? [];
    const sp = specs.length ? ['--', ...specs] : [];
    if (!run(diff('--cached')) || !run(diff('HEAD', ...sp)) || !run(untracked(specs))) return null;
  } else if (c.paths.length && !c.include && !c.all) {
    if (!run(diff('HEAD', '--', ...c.paths))) return null; // the named paths only (git's default with pathspecs)
  } else {
    if (!run(diff('--cached'))) return null;
    if (c.all && !run(diff())) return null;
    if (c.include && !run(diff('HEAD', '--', ...c.paths))) return null;
  }
  if (c.amend && !run(['diff-tree', '--no-commit-id', '--no-renames', '--root', '--name-only', '-r', '-z', 'HEAD'])) return null;
  return [...out];
}

interface CommitCtx {
  project: ProjectInfo; root: string; folder: Extract<FolderTarget, { kind: 'ok' }>; settings: LoadedSettings; act: HookAction;
  input: HookInput; deps: { userFile?: string; env?: NodeJS.ProcessEnv }; missing: boolean;
}

/**
 * How long a commit waits for the daemon to give the bead. Measured 2026-12-30 on 1,744 chunks: the bead's text takes 0.2 s, 0.9 s
 * among four such calls, and up to 5.9 s behind two whole `issue_show` calls of other sessions. After it the saved copy is judged.
 */
const COMMIT_READ_MS = 5000;
/** The one wait of a hook call, started by its first commit: several commits on a line, or two readings of it, share the time. */
const commitWaits = new WeakMap<HookInput, { over: boolean; end: Promise<null> }>();
function commitWait(call: HookInput): { over: boolean; end: Promise<null> } {
  const known = commitWaits.get(call);
  if (known) return known;
  const wait = { over: false, end: Promise.resolve(null) };
  wait.end = new Promise(ok => { setTimeout(() => { wait.over = true; ok(null); }, COMMIT_READ_MS).unref(); }); // the open request keeps the process alive
  commitWaits.set(call, wait);
  return wait;
}
const SAVED_COPY_LINE = 'commit: the KG daemon did not give the bead in time, so its saved copy was judged | fix: if you just edited the bead, run the commit again; if this line comes back, run kg stop first (the next kg call starts a new daemon)';

/**
 * For a linked worktree: the matching project folder inside the main worktree, else null. One git process
 * (`rev-parse --git-dir --git-common-dir --show-toplevel`: three lines, each resolved against `root`), for the layouts
 * whose main checkout the files cannot name (see `readCheckoutFiles`).
 */
function mainWorktreeRoot(root: string, timeoutMs?: number): string | null {
  const r = git(root, ['rev-parse', '--git-dir', '--git-common-dir', '--show-toplevel'], timeoutMs);
  const lines = r.stdout.split('\n').map(l => l.trim()).filter(Boolean);
  if (r.status !== 0 || lines.length !== 3) return null;
  let gd: string, common: string, top: string;
  try { [gd, common, top] = lines.map(l => realpathSync(resolve(root, l))); } catch { return null; }
  if (gd === common) return null;
  return matchingProjectIn(dirname(common), top, root);
}

/** `<mainTop>/<root's path inside its checkout `top`>` when that folder is a KG project, else null. */
function matchingProjectIn(mainTop: string, top: string, root: string): string | null {
  const cand = join(mainTop, relative(top, realpathSync(root)));
  return existsSync(join(cand, '.knowledge-graph', 'config.json')) ? cand : null;
}

/** Targets kg init writes (the artifact list): exact files, and the prefix of the hooks folder entry. */
function artifactTargets(): { files: Set<string>; prefixes: string[] } {
  const files = new Set<string>();
  const prefixes: string[] = [];
  try {
    for (const e of readArtifactList(artifactsDir())) {
      if (e.target.endsWith('/')) prefixes.push(`${e.target}kg-`); else files.add(e.target);
    }
  } catch { /* an unreadable list adds nothing: the data paths below still count */ }
  return { files, prefixes };
}

/**
 * U6 (review MED 7): what a commit may record on any branch. KG data folders, everything under .knowledge-graph/,
 * the files kg init installs (the artifact targets, the kg-* hooks), the shared settings and .gitignore (kg init edits
 * them). `rel` is relative to the project folder; null means the path is outside it.
 */
export function kgOwnedPath(rel: string | null): boolean {
  if (rel === null) return false;
  if (KG_DATA_PATHS.some(d => rel.startsWith(`${d}/`)) || rel.startsWith('.knowledge-graph/')) return true;
  if (rel === '.claude/settings.json' || rel === '.gitignore') return true;
  const t = artifactTargets();
  return t.files.has(rel) || t.prefixes.some(x => rel.startsWith(x));
}

/**
 * BR-4: true when `branch` changes at least one path against its target and every changed path is KG-owned, judged by
 * `kgOwnedPath` exactly as the commit gate does. A git error or an empty change is false: the normal gate then decides.
 */
function changeIsKgDataOnly(root: string, remote: string, target: string, branch: string): boolean {
  let range;
  try { range = diffHash(root, remote, target, { head: branch }).range; } catch { return false; } // plain-diff-hash: needs the git range of the branch
  const pre = git(root, ['rev-parse', '--show-prefix']);
  const changed = git(root, ['diff', '--no-renames', '--name-only', '-z', `${range.base}..${range.head}`]); // relative to the repository top, like commitPaths
  if (pre.status !== 0 || changed.status !== 0) return false;
  const prefix = pre.stdout.trim();
  const paths = changed.stdout.split('\0').filter(Boolean);
  return paths.length > 0 && paths.every(p => kgOwnedPath(p.startsWith(prefix) ? p.slice(prefix.length) : null));
}

/**
 * U5c (owner ruling 2026-12-11): a commit that records code needs a packet on its branch whose Epic, output contract and
 * task file are filled (no K2, P1, P2 or P3). A commit of KG data only passes on any branch (and before the "flow missing"
 * block). Fails open on a git error, another repository, a linked worktree without the packet, or an unreadable packet.
 */
async function commitCheck(c: CommitCtx): Promise<Outcome[]> {
  const info = c.act.commit as CommitInfo;
  const open = (why: string): Outcome[] => [{ kind: 'open', line: `${NOT_GATED}commit: ${why}` }];
  const where = c.folder.dir; // the folder the commit writes to (resolveFolder): a linked worktree of this repository counts, a nested clone does not
  const current = c.folder.branch;
  if (!current && !c.folder.sameCheckout) return open(`no branch is checked out in ${where}`);
  const paths = commitPaths(where, info);
  if (paths === null) return open('git could not list the paths of this commit');
  const prefix = git(c.root, ['rev-parse', '--show-prefix']);
  if (prefix.status !== 0) return open('git could not read the project folder');
  const pre = prefix.stdout.trim();
  if (paths.every(p => kgOwnedPath(p.startsWith(pre) ? p.slice(pre.length) : null))) return []; // nothing, or KG data only
  if (c.missing) return [{ kind: 'block', lines: [FLOW_MISSING_LINE] }];
  const block = (...lines: string[]): Outcome[] => [{ kind: 'block', lines, branch: current ?? undefined }];
  if (!current) return block('commit: HEAD is detached, so no packet applies | fix: check out the branch of your packet (for a rebase, KG_PR_GATE_SKIP="<reason>")');
  // D2 (review MED 1): the target branch itself takes no code commit, whatever the packet lookup would say below
  const settingsTarget = String(getSetting(c.settings, 'pr.target_branch'));
  const onTargetLine = `commit: ${current} is the target branch | fix: git switch -c <type>/<slug>, then load the kg-work skill (bead, Epic reviewed, kg change new), or move an existing packet with kg change rebind --branch <that branch>`;
  if (isTargetBranch(current, settingsTarget)) return block(onTargetLine);
  const noPacket = `commit: ${current} has no packet | fix: load the kg-work skill (branch, bead, Epic reviewed, kg change new <slug> --bead <ref>) before committing code`;
  const read = (sessionId?: string): Promise<Opened> =>
    openPacket({ root: c.root, branch: current, sessionId, userFile: c.deps.userFile, env: c.deps.env, parse: true, check: fullTemplateCheck });
  const wait = commitWait(c.input);
  let o: Opened;
  try { // a linked worktree shares the main checkout's KG, so this lookup is complete (knowle-rh8cloq)
    o = (wait.over ? null : await Promise.race([read(c.input.sessionId), wait.end])) ?? await read(''); // '' reads the bead from the sync folder: a slow daemon delays the check, it does not drop it
  }
  catch (e) {
    if (!(e instanceof OpenError)) return open((e as Error).message.split('\n')[0]);
    if (e.lookup === 'none') return block(noPacket);
    if (e.message === 'K2') return block(`commit: fill the Epic, output contract and task file first (K2) | fix: kg change lint`, ...e.lines);
    if (e.lookup === 'unreadable') return open(e.lines[0] ?? e.message); // M3: one broken folder must not stop every commit
    if (e.lookup) return block(...e.lines); // ambiguous
    return open(e.lines[0] ?? e.message);
  }
  // D2: a packet never lives on its own target branch (an old packet made before that rule is still refused code commits)
  if (isTargetBranch(current, settingsTarget, o.packet.target)) return block(onTargetLine);
  const model = o.model;
  if (!model) return open('the packet could not be read');
  // the file with the daemon's port is there while it runs: it was asked (never without a session), and the bead still came from the sync folder
  const savedCopy = c.input.sessionId !== '' && model.bead?.via === 'sync' && existsSync(join(o.project.kgDir, 'daemon.port'));
  const slots = [o.set.set.bead, fileDeclaring(o.set, 'requirements'), fileDeclaring(o.set, 'tasks')]
    .filter((n, i, all): n is string => !!n && o.modeFiles.includes(n) && all.indexOf(n) === i);
  const v: Violation[] = [];
  const out: Outcome[] = [];
  for (const name of slots) {
    const pf = model.files[name];
    if (!pf) {
      if (name === o.set.set.bead) out.push({ kind: 'open', line: `${NOT_GATED}commit: the bead ${o.packet.bead.ref || '(none)'} cannot be read, so its Epic is not judged` });
      else v.push({ rule: 'P1', file: `${name}.md`, reason: 'missing or empty' });
      continue;
    }
    v.push(...checkStructure(pf, o.set.roles[name], idKindsOf(o.set), projectRefPrefix(o.project.kgDir)), ...checkPlaceholders(pf, placeholderSource(o.set, name)));
  }
  if (v.length) {
    const ids = [...new Set(v.map(x => x.rule))].sort().join(', ');
    out.push({ kind: 'block', branch: current, lines: [`commit: fill the Epic, output contract and task file first (${ids}) | fix: kg change lint`, ...v.slice(0, 5).map(formatViolation), ...(savedCopy ? [SAVED_COPY_LINE] : [])] });
    return out;
  }
  // Epic knowle-mpwa6d9 BR-4: the Epic and the output contract each need a current agent review before a code commit; urgent never blocks (BR-5)
  if (!o.packet.urgent) out.push(...reviewCheck(o).map(r => savedCopy && r.kind === 'block' ? { ...r, lines: [...r.lines, SAVED_COPY_LINE] } : r));
  return out;
}

/** BR-4: block a code commit while the Epic or the output contract has no current review record (missing, or edited since). */
function reviewCheck(o: Opened): Outcome[] {
  const lines: string[] = [];
  const beadName = o.set.set.bead;
  if (o.packet.bead.ref && o.modeFiles.includes(beadName)) {
    const bead = o.model?.bead; // read by openPacket inside the hook's time limit: a second read here could hang on a stuck daemon
    if (bead) {
      const text = epicText(o.set.roles[beadName], bead.title, bead.description);
      if (!currentEpicRecord(o.project.kgDir, o.set.roles[beadName], bead.title, bead.description)) lines.push(`commit: ${staleReviewLine(o.project.kgDir, o.set, 'epic', `bead ${o.packet.bead.ref}`, text, text, REVIEW_FIX.epic(o.packet.bead.ref))}`);
    }
  }
  const outName = fileDeclaring(o.set, 'requirements');
  const outPath = outName ? join(o.dir, `${outName}.md`) : '';
  if (outPath && existsSync(outPath)) {
    const text = readFileSync(outPath, 'utf-8');
    if (!currentRecord(o.project.kgDir, 'output', text)) lines.push(`commit: ${staleReviewLine(o.project.kgDir, o.set, 'output', `${outName}.md of packet ${o.packet.id}`, text, o.model?.bead ? epicText(o.set.roles[beadName], o.model.bead.title, o.model.bead.description) : '', REVIEW_FIX.output)}`);
  }
  lines.push(...approvalLines(o, outPath && existsSync(outPath) ? readFileSync(outPath, 'utf-8') : null));
  return lines.length ? [{ kind: 'block', lines, branch: o.packet.branch }] : [];
}

/** board-approvals BR-5, BR-6: for the Epic and the output contract set to `owner`, one `commit: ...` line per point without an approved record of the text in hand. */
function approvalLines(o: Opened, outputText: string | null): string[] {
  const lines: string[] = [];
  const check = (point: ApprovalPoint, work: string, hash: string): void => {
    const line = approvalLine(point, approvalCheck(o.project.kgDir, point, work, hash));
    if (line) lines.push(`commit: ${line}`);
  };
  const beadName = o.set.set.bead;
  if (approvalWho(o.settings, 'epic') === 'owner' && o.packet.bead.ref && o.modeFiles.includes(beadName) && o.model?.bead) {
    check('epic', o.packet.bead.ref, epicSubject(o.set.roles[beadName], o.model.bead.title, o.model.bead.description).hash);
  }
  if (approvalWho(o.settings, 'output') === 'owner' && outputText !== null) check('output', o.packet.id, outputSubject(outputText).hash);
  return lines;
}

/**
 * D5: the one-line nudge `kg goal pre-edit` adds before a code edit when the flow is required and the branch has no packet
 * (working folder only; in a linked worktree also the main worktree's) or is a target branch. null = say nothing.
 * Fails open on anything: no git, a KG-owned file, a file outside the project, unreadable settings. The branch, and in a
 * linked worktree the main checkout, are read from git's own files (`readCheckoutFiles`: no process, no time limit, so the
 * KG's time budget never meets them). Git is asked, as before, only in the layouts files cannot answer (GIT_DIR or
 * GIT_WORK_TREE set, no `.git`, bare, reftable, a HEAD symref outside refs/heads/; for the main checkout also a worktree
 * whose common git folder is not named `.git`): at most two short calls (branch, main checkout in one process), each cut
 * off after NUDGE_GIT_MS and never shortened by the budget (the test-only KG_PUSH_NO_DEADLINE=1 lifts the cut to runGit's 30 s,
 * so a content check cannot fail on a slow machine). No daemon.
 */
const NUDGE_GIT_MS = 500;
const NUDGE_GIT_TEST_MS = 30_000;
export function noPacketNudge(project: ProjectInfo, filePath: string, deps: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): string | null {
  try {
    if (!flowRequired(project.projectDir)) return null;
    const gitMs = noDeadlineFromEnv() ? NUDGE_GIT_TEST_MS : NUDGE_GIT_MS;
    const abs = filePath ? resolve(project.workDir, filePath) : '';
    const rel = abs ? relative(project.workDir, abs) : null;
    if (rel !== null && (rel.startsWith('..') || isAbsolute(rel))) return null; // outside the project
    if (kgOwnedPath(rel)) return null;
    const files = readCheckoutFiles(project.workDir, deps.env ?? process.env);
    const branch = files.kind === 'files' ? files.branch : currentBranch(project.workDir, gitMs);
    if (!branch) return null;
    const settings = loadSettings({ ...projectSettingsRoots(project), userFile: deps.userFile, env: deps.env });
    const find = (kgDir: string, root: string): PacketJson | null => {
      try { return findPacket(kgDir, root, { branch }).packet; }
      catch (e) { if (!(e instanceof PacketLookupError && e.kind === 'none')) throw e; }
      return null;
    };
    let packet = find(project.kgDir, project.workDir);
    if (!packet) { // a linked worktree: the gate also looks in the main worktree (state/pr is gitignored)
      const main = files.kind === 'files' && files.mainTop !== 'ask'
        ? (files.mainTop ? matchingProjectIn(files.mainTop, files.top, project.workDir) : null)
        : mainWorktreeRoot(project.workDir, gitMs);
      if (main) packet = find(join(main, '.knowledge-graph'), main);
    }
    const onTarget = isTargetBranch(branch, String(getSetting(settings, 'pr.target_branch')), packet?.target);
    if (packet && !onTarget) return null;
    return 'No packet on ' + branch + ': a work request goes through kg-work first (branch, bead, the reviews of the Epic and output contract) before any code edit.';
  } catch { return null; }
}

/**
 * `kg pr gate --hook` (spec 9.4): block the author's own gap, open (with one line) what the hook
 * cannot judge, pass the rest. Silent where the flow is not adopted (spec 4.2).
 * Epic knowle-8zu3a0g: an action whose target folder lies in ANOTHER git repository that is a KG project B is judged by
 * B's own rules (`judgeProject` with B), under one head line naming B; every other action is judged by this project.
 * Epic knowle-y7px3gs: "this project" is the session's. A line that names its repository from a `cwd` in no KG project or in
 * another one is judged as that line with `cd <cwd> &&` in front, run from the session's project folder.
 */
/** What `hookDecision` takes besides the input. `handoff: false`, `ownPackageDir` and `handoffTimeoutMs` are parameters, never environment: nothing a command can set picks the judge. */
export interface HookDeps { userFile?: string; env?: NodeJS.ProcessEnv; handoff?: boolean; ownPackageDir?: string; handoffTimeoutMs?: number }
/** A judged project's result; `branches` names the branch of every block when each block has one (the hand-off asks about those). */
type Judged = HookResult & { branches?: string[] };

export async function hookDecision(input: HookInput, deps: HookDeps = {}): Promise<HookResult> {
  return decide(input, deps, repoReader(deps));
}

/** A word the shell reads as `text`, whatever it holds. */
const shellWord = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`;

/** Does a change command name the repository of `mine`? Not when `other`, the KG project of the folder it runs in, is a second clone of it (the change flow set up, its own remote naming it): that one has its own packets and judges. */
function namesRepoOf(x: HookAction, mine: ProjectInfo, other: ProjectInfo | null, repoOf: RepoReader): boolean {
  const named = x.kind === 'commit' || x.kind === 'push' ? null : namedRepo(x);
  if (!named || named !== repoOf(mine).repo) return false;
  if (!other) return true;
  const theirs = repoOf(other);
  return !(theirs.adopted && theirs.repo === named);
}

/**
 * Is `cwd` in no KG project or in another than the session's, while the line names the session project's repository? The
 * first question costs no git process; a second clone is not asked about here: the longer line's own routing finds it.
 */
function namedFromOutside(session: ProjectInfo, cwd: string, actions: HookAction[], repoOf: RepoReader): boolean {
  if (discoverProject(cwd, true)?.kgDir === session.kgDir) return false;
  const changes = actions.filter(x => x.kind !== 'commit' && x.kind !== 'push' && namedRepo(x));
  return changes.length > 0 && changes.some(x => namedRepo(x) === repoOf(session).repo);
}

async function decide(input: HookInput, deps: HookDeps, repoOf: RepoReader): Promise<HookResult> {
  const refusal = answerAddressRefusal(input.command); // board-approvals-ui BR-13: before any project lookup, in every folder
  if (refusal) return { code: 2, lines: [refusal] };
  const read = readings(input.command);
  const all = read.flatMap(r => r.actions);
  const noEnd = read[0].noEnd;
  if (all.length === 0 && !noEnd) return { code: 0, lines: [] };
  const session = input.sessionDir ? discoverProject(input.sessionDir, true) : null;
  if (session && namedFromOutside(session, input.cwd, all, repoOf)) {
    // one rule set: the longer line from the session's folder, so routing, head lines and the newer build's answer are that line's
    return decide({ ...input, sessionDir: undefined, cwd: session.workDir, command: `cd ${shellWord(input.cwd)} && ${input.command}` }, deps, repoOf);
  }
  const project = discoverProject(input.cwd);
  if (!project) return { code: 0, lines: [] };
  if (noEnd) { // in place of all other answers, where this project judges a push; elsewhere the commands in front go on as usual
    const refused = await judgeProject(project, [], null, input, deps, [], [], repoOf, true);
    if (refused.code === 2 || !all.length) return refused;
  }
  // only the session's project (the cwd's without a session folder) takes a command back by its name; from another kg project the folder decides
  const byName = !session || session.kgDir === project.kgDir;
  // two readings that differ are two lines to this judge, each with its own skip reason: both must pass
  const passed: RecordEdit[][] = [];
  const records: SkipRecord[][] = []; // what a skip writes, per reading: stored once both passed
  const lines: string[] = [];
  for (const a of read.filter(r => r.actions.length)) {
    const skips: SkipRecord[] = [];
    records.push(skips);
    const mine: HookAction[] = [];
    const others = new Map<string, { project: ProjectInfo; actions: HookAction[] }>();
    for (const found of a.actions) {
      const act = asJudged(input.cwd, found);
      const other = act.dir ? otherProjectOf(project, input.cwd, act.dir) : null;
      if (!other || (byName && namesRepoOf(act, project, other, repoOf))) { mine.push(act); continue; }
      const group = others.get(other.workDir) ?? { project: other, actions: [] };
      group.actions.push(act);
      others.set(other.workDir, group);
    }
    const judged: Array<{ result: Judged; head: string | null }> = [];
    const edits: RecordEdit[] = [];
    if (mine.length) {
      const result = await judgeProject(project, mine, a.skipReason, input, deps, edits, skips, repoOf);
      judged.push({ result: { ...result, lines: [...new Set(result.lines)] }, head: null }); // several commands of one line can draw the same line: said once
    }
    for (const g of others.values()) judged.push({ result: await judgeProject(g.project, g.actions, a.skipReason, input, deps, edits, skips, repoOf), head: `kg-pr-gate: judged by the KG project at ${g.project.workDir}; run each fix there` });
    const blocked = judged.some(j => j.result.code === 2);
    const said = judged.filter(j => !blocked || j.result.code === 2).flatMap(j => (j.result.lines.length ? [...(j.head ? [j.head] : []), ...j.result.lines] : []));
    if (!blocked) { lines.push(...said); passed.push(edits); continue; }
    if (read.length === 1) skips.forEach(r => r.write()); // one reading: a skip is recorded though another project blocks
    if (others.size === 0 && deps.handoff !== false) {
      const lifted = handOff(project, judged[0].result, input, deps);
      // the newer build judged the whole line and applied its ready-record changes itself, in command order: applying the installed build's share again could undo them
      if (lifted) return lifted;
    }
    return { code: 2, lines: said };
  }
  const skips = records.flat(); // of two readings an equal record is stored once, another one is stored too
  (read.length > 1 ? [...new Map(skips.map(s => [s.key, s])).values()] : skips).forEach(r => r.write());
  lines.push(...applyEdits(editsOfOne(passed), input.sessionId));
  return { code: 0, lines: passed.length > 1 ? [...new Set(lines)] : lines };
}

/**
 * Epic knowle-btlkh93: the installed kg blocked, and every block names one branch checked out in one folder. When the build
 * in that folder qualifies (src/build-stamp.ts) it judges the same command again as `change gate --hook --no-handoff`. A pass
 * lifts the block (recorded in the packet and in the activity log); a block of its own is returned in place of the installed
 * one; no usable answer or a build that does not qualify leaves the installed block with one more line. null = no candidate:
 * the installed result stands, unchanged.
 */
function handOff(project: ProjectInfo, res: Judged, input: HookInput, deps: HookDeps): HookResult | null {
  const branches = res.branches ?? [];
  if (branches.length !== 1) return null;
  const folder = folderOfBranch(project.projectDir, branches[0]);
  if (!folder) return null;
  const own = ownCommit(deps.ownPackageDir ?? defaultOwnPackageDir());
  const q = qualify(folder, own);
  if (!q.ok) return q.why === null ? null : { code: 2, lines: [...res.lines, `kg-pr-gate: newer build not used: ${q.why}`] };
  const stdin = JSON.stringify({ tool_name: 'Bash', cwd: input.cwd, session_id: input.sessionId ?? '', tool_input: { command: input.command } });
  const run = runChild(q.cli, ['change', 'gate', '--hook', '--no-handoff'], { cwd: input.cwd, env: deps.env ?? {}, input: stdin, timeoutMs: deps.handoffTimeoutMs });
  const none = (why: string): HookResult => ({ code: 2, lines: [...res.lines, `kg-pr-gate: ${noAnswerText(q.commit, why)}`] });
  if (run.kind === 'gone') return none(run.why);
  const out = splitLines(run.stderr);
  if (run.code === 2 && out.includes('kg-pr-gate: blocked')) return { code: 2, lines: out.filter(l => l !== 'kg-pr-gate: blocked') };
  if (run.code !== 0) return none(`exit ${run.code}`);
  if (out.some(l => l.startsWith(`${NOT_GATED}internal error`))) return none('internal error');
  const installed = (own as { commit: string }).commit;
  const ids = blockIds(res.lines);
  let remote = 'origin';
  try { remote = String(getSetting(loadSettings({ ...projectSettingsRoots(project), userFile: deps.userFile, env: deps.env }), 'pr.remote')); } catch { /* the default remote */ }
  const packetDirs: string[] = [];
  try { packetDirs.push(findPacket(project.kgDir, project.workDir, { branch: branches[0] }).dir); } catch { /* no packet for that branch: the activity line still records it */ }
  recordLift({ kgDir: project.kgDir, packetDirs, remote, command: input.command, session: input.sessionId ?? '', installed, newer: q.commit, ids, workDir: folder });
  return { code: 0, lines: [...out, `kg-pr-gate: judged by the newer build ${short7(q.commit)} (the installed kg ${short7(installed)} blocked with ${ids}); recorded in the packet and in .knowledge-graph/activity.log`] };
}

/** Apply the ready-record changes of a line in the order of its commands; the returned lines are for the hook's output. A packet that cannot be written stays as it was. */
function applyEdits(list: RecordEdit[], sessionId: string | undefined): string[] {
  const out: string[] = [];
  for (const e of [...list].sort((x, y) => x.at - y.at)) {
    try {
      if (e.kind === 'withdraw') {
        let withdrawn = false;
        updatePacket(e.dir, packet => {
          if (!packet.handed_over?.ready?.at) return false;
          packet.handed_over.ready = { at: '', diff_hash: '', packet_hash: '' };
          packet.handed_over.draft = true;
          withdrawn = true;
        });
        if (!withdrawn) continue;
        appendActivity(join(e.kgDir, 'activity.log'), { ts: new Date().toISOString(), session: sessionId || 'unknown', event: 'pr_ready_withdrawn', packet: e.id, command: e.command });
        out.push(`kg-pr-gate: ${e.id} is back to draft: its ready hand-over is withdrawn`);
      } else {
        updatePacket(e.dir, packet => {
          packet.handed_over.ready = { at: new Date().toISOString(), diff_hash: e.diffHash, packet_hash: e.packetHash };
          packet.handed_over.draft = false;
        });
        out.push(`kg-pr-gate: ${e.id} is marked ready: its ready record is written for diff ${short(e.diffHash)}`);
      }
    } catch { /* unreadable packet: the next ready export corrects it */ }
  }
  return out;
}

/** The KG project of another git repository that `dir` (a command's target folder, relative to `cwd`) lies in; null when `dir` is in this project's repository, unreadable, or holds no KG project. */
function otherProjectOf(project: ProjectInfo, cwd: string, dir: string): ProjectInfo | null {
  const f = resolveFolder(project.workDir, cwd, dir);
  return f.kind === 'other-repo' ? discoverProject(f.dir, true) : null;
}

/** The repository a command names: by the address of a change, else by --repo / -R, else by a GH_REPO kg can tell (R-14); null when it names none. */
const namedRepo = (x: HookAction): string | null => (x.changeRef && parseChangeRef(x.changeRef)?.repo) || (x.named && repoPath(x.named)) || (x.told.repo && x.repo ? repoPath(x.repo) : null);

/** The repository in the full web address of a change; null for a number, a branch or no change. */
const addressRepo = (x: HookAction): string | null => (x.changeRef && parseChangeRef(x.changeRef)?.repo) || null;

/** kg cannot tell the repository a merge names (`unclearProject`); the address of a change says it whatever `-R` or `GH_REPO` holds. Only a merge asks this: opening a change and marking it ready keep their own answers. */
const unclearRepo = (x: HookAction): boolean => x.kind === 'merge' && !!x.repo && unclearProject(x.repo) && !addressRepo(x);

/** `repo`: `owner/name` of a project's own pull-request remote, '' = it has none or its settings cannot be read. `adopted`: its settings hold the change-flow section. */
type RepoReader = (project: ProjectInfo, remote?: string) => { repo: string; adopted: boolean };
/** Reads each project once per decision. */
function repoReader(deps: HookDeps): RepoReader {
  const known = new Map<string, ReturnType<RepoReader>>();
  return (project, remote) => {
    let read = known.get(project.workDir);
    if (read) return read;
    read = { repo: '', adopted: false };
    try {
      const settings = loadSettings({ ...projectSettingsRoots(project), userFile: deps.userFile, env: deps.env });
      const url = git(project.workDir, ['remote', 'get-url', remote ?? String(getSetting(settings, 'pr.remote'))]).stdout.trim();
      read = { repo: url ? repoPath(url) : '', adopted: settings.adopted };
    } catch (e) { if (!(e instanceof SettingsError)) throw e; }
    known.set(project.workDir, read);
    return read;
  };
}

/** The judgement of `actions` (the ones on one project's repository) by that project's own rules; every project, this one or another, goes through here. */
async function judgeProject(project: ProjectInfo, actions: HookAction[], skipReason: string | null, input: HookInput, deps: HookDeps, edits: RecordEdit[], records: SkipRecord[], repoOf: RepoReader, noEnd = false): Promise<Judged> {
  const root = project.workDir; // git questions; the project files (settings, installed.json) are read from projectDir
  let settings;
  try { settings = loadSettings({ ...projectSettingsRoots(project), userFile: deps.userFile, env: deps.env }); }
  catch (e) { if (e instanceof SettingsError) return { code: 0, lines: [`${NOT_GATED}${e.message}`] }; throw e; }
  // U5a [H1]: without a pr section the block applies only where the work-loop kg init ran (kg-work recorded); else silent as before.
  let required = false;
  try { required = flowRequired(project.projectDir); } catch { /* fail open */ }
  const missing = !settings.adopted;
  if (missing && !required) return { code: 0, lines: [] };
  const fatal = settings.findings.filter(f => f.fatal);
  if (fatal.length) return { code: 0, lines: [`${NOT_GATED}settings refused (${fatal.map(f => f.rule).join(', ')})`] };
  if (git(root, ['rev-parse', '--show-toplevel']).status !== 0) return { code: 0, lines: [`${NOT_GATED}not a git repository`] };
  if (noEnd) return { code: 2, lines: [missing ? FLOW_MISSING_LINE : NO_END_LINE] }; // no skip lifts it, nothing is recorded
  const remote = String(getSetting(settings, 'pr.remote'));
  // every action is judged for the folder it acts on (gate-target.ts), never for the folder the hook runs in
  const folders = new Map<HookAction, FolderTarget>();
  const folderOf = (x: HookAction): FolderTarget => { let f = folders.get(x); if (!f) { f = resolveFolder(root, input.cwd, x.dir); folders.set(x, f); } return f; };
  /** The branch a command that names none means: the one checked out in the folder it runs in, whatever repository that is (gh and glab take it); null = none there. */
  const branchOf = (x: HookAction): string | null => { const f = folderOf(x); return f.kind === 'ok' ? f.branch : f.kind === 'other-repo' ? currentBranch(f.dir) : null; };

  const thisRepo = repoOf(project, remote).repo; // '' = no pull-request remote: only the other-repository checks are skipped
  /**
   * Is the change or branch a command names one of this repository (R-7, R-8)? An address or --repo says which repository; else
   * GH_REPO, else the folder. What kg cannot tell counts as another repository. Only this question asks what kg can tell (R-15).
   */
  const onThisRepo = (x: HookAction): boolean => {
    if (unclearRepo(x)) return false;
    if (thisRepo) {
      const named = namedRepo(x);
      if (named) return named === thisRepo;
      if (!x.told.repo) return false;
    }
    return folderTold(input.cwd, x) && folderOf(x).kind === 'ok';
  };
  if (skipReason && !missing) {
    const at = new Date().toISOString();
    for (const act of actions) {
      // the packets the action is about: the change a number or address names, else the branches it targets in the folder it acts on
      const hits: { dir: string; packet: PacketJson; head: string | null }[] = [];
      const lastCommit = (cwd: string, rev: string): string | null => { const r = git(cwd, ['rev-parse', '--verify', '-q', `${rev}^{commit}`]); return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null; };
      if (!onThisRepo(act)) continue;
      if (act.changeRef) {
        const ref = parseChangeRef(act.changeRef);
        if (ref) {
          const f = lookupChange(project.kgDir, ref, thisRepo);
          if (f.kind === 'found') { const packet = f.entry.packet as PacketJson; hits.push({ dir: f.entry.dir, packet, head: lastCommit(root, packet.branch) }); }
        }
      } else {
        const f = folderOf(act);
        for (const t of targetsOf(act, branchOf(act))) {
          try {
            const found = findPacket(project.kgDir, root, { branch: t.branch });
            // a push sends the commit its folder names; any other action measures the named branch's last commit
            hits.push({ dir: found.dir, packet: found.packet, head: act.kind === 'push' && f.kind === 'ok' ? lastCommit(f.dir, t.src) : lastCommit(root, t.branch) });
          } catch { /* no packet for that branch: the activity line still records it */ }
        }
      }
      for (const h of hits) {
        try {
          let hash = '';
          if (h.head) { try { hash = diffHash(root, remote, h.packet.target, { head: h.head }).hash; } catch { /* recorded without a hash */ } } // plain-diff-hash: a gate-skip record: recorded, never judged
          records.push({ key: JSON.stringify([h.dir, skipReason, act.text]), write: () => { try { updatePacket(h.dir, p => { p.gate_bypass.push({ at, kind: 'hook', reason: skipReason, command: act.text, diff_hash: hash }); }); } catch { /* an unwritable packet: the activity line still records it */ } } });
          // a skipped mark-ready is still the real mark-ready: the ready record follows it, so S3 guards the pushes after it
          if (hash && (act.kind === 'ready' || (act.kind === 'open' && !act.draft))) edits.push({ kind: 'ready', at: act.index, kgDir: project.kgDir, dir: h.dir, id: h.packet.id, diffHash: hash, packetHash: h.packet.handed_over?.packet_hash ?? '' });
        } catch { /* an unwritable packet: the activity line still records it */ }
      }
    }
    records.push({ key: JSON.stringify([project.kgDir, skipReason]), write: () => appendActivity(join(project.kgDir, 'activity.log'), { ts: at, session: input.sessionId || 'unknown', event: 'pr_gate_bypass', reason: skipReason, command: actions.map(x => x.text).join(' ; ') }) });
    return { code: 0, lines: [`kg-pr-gate: bypassed (${skipReason}); recorded in the packet and in .knowledge-graph/activity.log`] };
  }

  const outcomes: Outcome[] = [];
  /** The packet a mark-draft action puts back to draft: by number or address, else by the branch it names or the folder it acts on. */
  type MarkTarget = { kind: 'found'; dir: string; packet: PacketJson } | { kind: 'tie'; ids: string[]; number: string } | { kind: 'none' };
  const marks = new Map<HookAction, MarkTarget>();
  const markTarget = (x: HookAction): MarkTarget => {
    let m = marks.get(x);
    if (m) return m;
    m = { kind: 'none' };
    if (!onThisRepo(x)) { marks.set(x, m); return m; } // it acts on another repository: not on this change
    if (x.changeRef) {
      const ref = parseChangeRef(x.changeRef);
      if (ref) {
        const f = lookupChange(project.kgDir, ref, thisRepo);
        if (f.kind === 'found') m = { kind: 'found', dir: f.entry.dir, packet: f.entry.packet as PacketJson };
        else if (f.kind === 'tie') m = { kind: 'tie', ids: f.ids, number: ref.number };
      }
    } else {
      const named = x.branch ?? (folderTold(input.cwd, x) ? branchOf(x) : null); // the branch of a folder kg cannot tell names nothing
      if (named) { try { const f = findPacket(project.kgDir, root, { branch: named }); m = { kind: 'found', dir: f.dir, packet: f.packet }; } catch { /* no packet */ } }
    }
    marks.set(x, m);
    return m;
  };
  for (const act of actions) {
    if (act.kind === 'mark-draft' && !missing) { // only lowers readiness: never blocked, and silent without a packet or a ready record; asked before the folder, as the push it frees asks (below)
      const m = markTarget(act);
      if (m.kind === 'tie') outcomes.push({ kind: 'open', line: `${NOT_GATED}change ${m.number} is recorded by packets ${m.ids.join(' and ')}; no ready record dropped` });
      else if (m.kind === 'found') edits.push({ kind: 'withdraw', at: act.index, kgDir: project.kgDir, dir: m.dir, id: m.packet.id, command: act.text }); // whether a ready record is still there is read when it is applied: an earlier mark-ready of the line may write one
      if (m.kind !== 'none') continue;
    }
    const folder = folderOf(act);
    const elsewhere = folder.kind === 'other-repo' ? `${act.tool} runs outside this repository: ${folder.dir} is a different repository`
      : folder.kind === 'unknown' ? `${act.tool} runs outside this repository: git cannot read a repository at ${folder.dir}`
      : act.kind !== 'mark-draft' && addressRepo(act) && thisRepo && addressRepo(act) !== thisRepo ? `${act.changeRef} is not this repository's ${remote}`
      : unclearRepo(act) ? `kg cannot tell which project ${act.repo} is | fix: write the project's full name, or in an api address only the placeholder ${act.tool.startsWith('glab') ? ':fullpath' : '{owner}/{repo}'}, then the command is checked`
      : act.repo && thisRepo && repoPath(act.repo) !== thisRepo ? `${act.repo} is not this repository's ${remote}` : null;
    // opening, marking ready and merging act on the repository they name, from any folder; a commit and a push act on their folder
    const byName = act.kind !== 'commit' && act.kind !== 'push' && onThisRepo(act);
    if (elsewhere && !byName) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${elsewhere}` }); continue; }

    if (act.kind === 'commit' && folder.kind === 'ok') { // before the missing block: KG-data-only commits pass there too (M4)
      if (required) outcomes.push(...await commitCheck({ project, root, folder, settings, act, input, deps, missing }));
      continue;
    }
    if (act.kind === 'mark-draft') {
      // a mark-draft that withdraws nothing because kg cannot tell says so; one that names a repository has its own answer
      const named = (act.changeRef && parseChangeRef(act.changeRef)?.repo) || act.named;
      if (!missing && !named && !act.told.repo && thisRepo) outcomes.push({ kind: 'open', line: `${NOT_GATED}GH_REPO, which kg cannot tell, is not this repository's ${remote}` });
      else if (!missing && !named && !folderTold(input.cwd, act)) outcomes.push({ kind: 'open', line: `${NOT_GATED}${act.tool} runs outside this repository: kg cannot tell the folder of this line` });
      continue;
    }
    if (missing) {
      if (act.kind === 'open' && act.draft) continue; // a draft opens ungated, as when adopted
      if (!outcomes.some(o => o.kind === 'block')) outcomes.push({ kind: 'block', lines: [FLOW_MISSING_LINE] });
      continue;
    }
    if (act.kind === 'push' && folder.kind === 'ok') {
      if (act.unjudged) { outcomes.push({ kind: 'open', line: `kg-pr-gate: ${act.unjudged}` }); continue; }
      for (const t of targetsOf(act, folder.branch)) {
        let found;
        try { found = findPacket(project.kgDir, root, { branch: t.branch }); }
        catch (e) { if (e instanceof PacketLookupError && e.kind === 'none') continue; outcomes.push({ kind: 'block', lines: [`packet: ${(e as Error).message}`] }); continue; }
        const ready = found.packet.handed_over?.ready;
        if (!ready?.at) continue; // never handed over as ready: pushes are free (S3)
        // a mark-draft command of this packet, joined to the push by an unbroken `&&`: the ready record goes with it, so the push is free
        if (actions.some(x => x.kind === 'mark-draft' && act.afterDraft.includes(x.id) && markTarget(x).kind === 'found' && (markTarget(x) as { dir: string }).dir === found.dir)) continue;
        // the commit the push sends is read in the folder the push acts on (a linked worktree has its own HEAD); never root's HEAD instead
        const commit = git(folder.dir, ['rev-parse', '--verify', '-q', `${t.src}^{commit}`]);
        if (commit.status !== 0 || !commit.stdout.trim()) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${t.src} names no commit in ${folder.dir}` }); continue; }
        let now = '';
        try { now = diffHash(root, remote, found.packet.target, { head: commit.stdout.trim() }).hash; } // plain-diff-hash: measures the commit being pushed
        catch (e) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${(e as Error).message.split('\n')[0]}` }); continue; }
        if (now !== ready.diff_hash) outcomes.push({ kind: 'block', branch: t.branch, lines: [`S3 push: ${t.branch} was handed over for diff ${short(ready.diff_hash)}, this push makes it ${short(now)} | fix: kg change evidence run ..., kg change evidence sync, kg change export --url <address>, then push and replace the attached files; or, when a proof needs the pushed commit (CI): ${draftRoute(found.packet.change.url)} (when ${hostTool(found.packet.change.url)} answers that the change is already a draft, the ready record is dropped all the same: git push again), then after the proofs kg change export --url <address> and ${markReadyCommand(found.packet.change.url)}, each as its own call`] });
      }
      continue;
    }
    if (act.draft) continue; // a draft opens ungated
    let branch: string;
    let packetDir: string | null = null;
    if (act.changeRef) { // BR-2, BR-3: the change a number or an address names, found among the packets of THIS repository
      const ref = parseChangeRef(act.changeRef);
      if (!ref) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${act.changeRef} names no pull or merge request` }); continue; }
      if (ref.repo && thisRepo && ref.repo !== thisRepo) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${act.changeRef} is not this repository's ${remote}` }); continue; }
      const found = lookupChange(project.kgDir, ref, thisRepo);
      const shown = `${act.tool.startsWith('glab') ? '!' : '#'}${ref.number}`;
      if (found.kind === 'none') { outcomes.push({ kind: 'block', lines: [`change ${shown}: no work packet recorded it | fix: run kg change export --draft --url <address> as its own call first (the gate judges the whole command line before any part runs); it records the number of a draft change; a change outside the work loop is marked ready or merged by the person outside Claude Code`] }); continue; }
      if (found.kind === 'tie') { outcomes.push({ kind: 'block', lines: [`change ${shown}: packets ${found.ids.join(' and ')} recorded it with the same record time (or none) | fix: kg change export --draft --url <address> on the packet that owns it, or delete the other packet folder`] }); continue; }
      branch = (found.entry.packet as PacketJson).branch;
      packetDir = found.entry.dir;
    } else {
      const named = act.branch ?? branchOf(act);
      if (!named) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${elsewhere ?? 'HEAD is detached and the command names no change'}` }); continue; }
      branch = named;
    }
    let packetOfBranch: PacketJson | null = null;
    try { const f = findPacket(project.kgDir, root, { branch }); packetOfBranch = f.packet; packetDir ??= f.dir; } catch { /* no packet: runGate below says so */ }
    const targetBranch = packetOfBranch?.target ?? String(getSetting(settings, 'pr.target_branch'));
    // a mark-ready the hook lets through writes the ready record S3 compares pushes with (never an export: a push between the two would be blocked)
    const markReady = (): void => {
      if ((act.kind !== 'ready' && act.kind !== 'open') || !packetOfBranch || !packetDir) return;
      const tip = git(root, ['rev-parse', '--verify', '-q', `${branch}^{commit}`]);
      if (tip.status !== 0 || !tip.stdout.trim()) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${branch} names no commit here; no ready record written` }); return; }
      try { edits.push({ kind: 'ready', at: act.index, kgDir: project.kgDir, dir: packetDir, id: packetOfBranch.id, diffHash: diffHash(root, remote, packetOfBranch.target, { head: tip.stdout.trim() }).hash, packetHash: packetOfBranch.handed_over?.packet_hash ?? '' }); } // plain-diff-hash: measures the commit S3 will see
      catch (e) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${(e as Error).message.split('\n')[0]}; no ready record written` }); }
    };
    if (changeIsKgDataOnly(root, remote, targetBranch, branch)) { markReady(); continue; } // BR-4: the commit gate lets this change land anywhere; so does the PR gate
    // the gate reads the change from the checkout that holds the branch it judges (gate-target.ts), not from the folder the hook runs in
    const g = await withBranchCheckout(root, branch, dir => runGate({ root: dir, branch, sessionId: input.sessionId, userFile: deps.userFile, env: deps.env }))
      ?? await runGate({ root, branch, sessionId: input.sessionId, userFile: deps.userFile, env: deps.env }); // no such branch: the lookup says so
    if (g.exitCode === 4 && !g.lines.some(l => l.startsWith('K2'))) { outcomes.push({ kind: 'open', line: `${NOT_GATED}the team's template set is unusable (K1); run kg change templates check` }); continue; }
    const lines = g.exitCode === 0 ? [] : [...g.lines];
    // S4: the reviewer reads the account the last export wrote
    if (g.opened && accountChanged(g.opened)) lines.push(`S4 ${g.opened.set.set.account}.md: changed after the last export, so the description of the change is an old one | fix: kg change export${g.opened.packet.change.url ? ' --url <address>' : ''}, run the command it prints, then run this command again`);
    // S2: the change must show the content the evidence describes
    const pushesHere = (x: HookAction): boolean => x.pushes && folderOf(x).kind === 'ok'; // a push from another repository's folder sends other commits
    const pushedEarlier = pushesHere(act) || actions.some(x => x.index < act.index && pushesHere(x) && targetsOf(x, branchOf(x)).some(t => t.branch === branch));
    if (!pushedEarlier) {
      const pushed = git(root, ['rev-parse', '--verify', '-q', `${branch}@{push}`]);
      if (pushed.status !== 0) lines.push(`S2 branch ${branch}: never pushed | fix: push first (git push -u ${remote} ${branch}), then run the command again`);
      else {
        const head = git(root, ['rev-parse', branch]).stdout.trim();
        const shown = pushed.stdout.trim();
        if (head && head !== shown) lines.push(`S2 branch ${branch}: HEAD ${head.slice(0, 7)} is not pushed; the change would show ${shown.slice(0, 7)} | fix: git push, then run the command again`);
      }
    }
    // BR-2, BR-4: a merge judged through a branch (no number named) needs the change that branch's packet recorded
    if (!lines.length && act.kind === 'merge' && !act.changeRef && packetOfBranch && !packetOfBranch.change.url) {
      lines.push(`merge: packet ${packetOfBranch.id} never recorded its change number | fix: kg change export --draft --url <address> records it, then run the merge again`);
    }
    if (lines.length) outcomes.push({ kind: 'block', lines, branch });
    else markReady();
  }
  const blocks = outcomes.flatMap(o => (o.kind === 'block' ? o.lines : []));
  if (blocks.length) {
    const blockOutcomes = outcomes.filter((o): o is Extract<Outcome, { kind: 'block' }> => o.kind === 'block');
    const named = blockOutcomes.every(o => o.branch);
    return { code: 2, lines: blocks, branches: named ? [...new Set(blockOutcomes.map(o => o.branch as string))] : undefined };
  }
  return { code: 0, lines: outcomes.flatMap(o => (o.kind === 'open' ? [o.line] : [])) };
}
