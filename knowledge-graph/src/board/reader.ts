/**
 * kg board reader (Epic knowle-79m9b55): turns the machine's project list into the data of the board page.
 * Read only and daemon free: it reads `~/.knowledge-graph/registry.json`, then per project the sync files
 * (`sync/chunks`, `sync/edges`), the packets (`state/pr`) and the review records (`state/reviews`), and decides
 * everything the page shows (stage, k/n, blocked mark, waiting rows, verdicts, panel fields) on this side.
 *
 * Never called from here: the registry helpers that write (`loadRegistry`, `registerProject`, ...), the daemon,
 * `activeTemplateSet` (it runs `git status`, which can rewrite `.git/index`) and any write helper.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { createHash } from 'crypto';
import { spawn } from 'child_process';
import { readJsonDir, isLiveItem, supersededIds } from '../promises.js';
import { splitBeadContent, withoutCloseNotes } from '../pr/bead.js';
import { diffHashAsync, type GitResult } from '../pr/diff-hash.js';
import { epicText } from '../pr/render.js';
import { loadTemplateSet, checkTemplateSet, effectiveModes, fileDeclaring, shippedTemplatesDir, PROJECT_TEMPLATES_REL, type TemplateSet } from '../pr/templates.js';
import { currentEpicRecord, currentRecord, listRecords, type ReviewRecord } from '../pr/agent-review.js';
import { listPackets } from '../pr/packet-store.js';
import { repoPath, parseChangeRef } from '../pr/gate-target.js';
import { gitBin } from '../git-bin.js';
import { loadSettings, getSetting } from '../pr/settings.js';
import { PR_DEFAULTS, type ApprovalPoint } from '../pr/config.js';
import { approvalWho, judgeApproval, type CheckStatus } from '../approvals/check.js';
import { epicSubject, outputSubject } from '../approvals/subject.js';
import { listApprovals, type ApprovalRecord } from '../approvals/store.js';
import { parseBeadLink, flipRelation, isProposed } from '../links/bead-links.js';
import { classifyFolder, type FolderKind } from '../project-missing.js';

export const BOARD_GIT_MS = 2000;
/**
 * Most projects whose git runs at once, and so the most git processes at once (a project's own calls run one after another).
 * A process start costs more when many start together, and where a security agent slows each exec by the number of execs in
 * flight, the last of 14 projects started at once waited out its whole 2000 ms budget. Forced run (a fake git of 300 ms per exec
 * in flight, 14 projects): all at once 12 to 13 timed out; a cap of 4: 0 to 2; of 3: 0 to 4; of 2: 0 in 5 of 5 runs. 2 is the
 * largest cap that held, so a project's wait is one other exec ahead of it. 14 projects take 7 rounds.
 */
export const BOARD_GIT_PARALLEL = 2;

export type Stage = 'open' | 'planned' | 'building' | 'change_open' | 'merged' | 'closed';
export type Verdict = 'pass' | 'needs_review' | 'fail' | 'none';
export type ReviewState = 'waiting' | 'reviewed' | 'review covers an older hand-over';

export interface BoardOptions {
  /** The folder holding `.knowledge-graph/registry.json`; default: the home folder, read at call time. */
  home?: string;
  now?: Date;
  /** The git budget of one project in milliseconds; default `BOARD_GIT_MS`. */
  gitTimeoutMs?: number;
}
/** The window in which a project counts as active: a sign of work no older than this many days before `now`. */
export const BOARD_ACTIVE_DAYS = 14;
export interface BoardProject {
  name: string; folder: string; id: string; color: number; git_timed_out: boolean;
  /** The newest sign of work (a bead or step `updated_at`, a packet `updated_at`, a tick, a run file, a step marker), an ISO time; null when there is none. */
  last_work: string | null;
  /** `last_work` is no older than `BOARD_ACTIVE_DAYS` before `now` (a time after `now` counts as now). */
  active: boolean;
}
export type ApprovalState = 'approved' | 'waiting' | 'rejected' | 'changed' | 'unknown' | 'urgent' | 'not_asked';
/** Where the owner's answer for one point stands; `reason` is the rejection's. */
export interface BoardApproval { state: ApprovalState; reason: string }
export interface BoardStep { ref: string; summary: string; closed: boolean }
export interface BoardBead {
  project: string; folder: string; color: number; ref: string; title: string; priority: string | null;
  stage: Stage; k: number | null; n: number | null; blocked: boolean;
  /** The bead's own status is `blocked` (not closed): the mark a person set, apart from `blocked` that open blockers also raise. */
  marked_blocked: boolean;
  blocked_by: { ref: string; status: string }[];
  packet: { id: string; branch: string; target: string } | null; steps: BoardStep[];
  verdicts: { epic: Verdict; output: Verdict };
  /** Per point the owner decides, on a bead that is not closed; null: the page shows the agent review as the status (an agent point, a closed bead, no packet for the output contract). */
  approvals: { epic: BoardApproval | null; output: BoardApproval | null };
  change: { url: string; href: string | null } | null;
  urgent: boolean; review_state: ReviewState | null; merge_unknown: boolean; not_in_sync: boolean; closed_by: string | null;
  /** The latest sign of work on a building bead (tick, run file, step marker), an ISO time; null otherwise. */
  last_activity: string | null;
  /** The time the bead moved into its column, and what that time records. */
  moved: Moved;
  parts: { n: number; k: number; m: number } | null; part_list: { ref: string; stage: Stage | 'unknown' }[];
  /** The beads of this project whose blocked-by list names this one (its parents), the one with the most counted parts first, ties by ref. */
  parents: string[];
  links: BoardLink[];
  /** The files of the bead a person can open (packet board-files): the Epic first, then, when a packet folder is here, the set's other files and its validation file. */
  files: BoardFile[];
  /** Lines about a bead whose packet folder is not on this machine (one per packet its step beads name), or `No packet yet.`; empty when a packet folder is here. */
  packet_notes: string[];
  /** The bead's project has a usable template set, so its reviews can be read and opened. */
  review_links: boolean;
}
export type MovedKind = 'created' | 'planned' | 'started' | 'started_saved' | 'ready' | 'merged' | 'last_commit' | 'closed' | 'closed_saved' | 'closed_day' | 'changed' | 'unknown';
/** `at`: an ISO time; `day` (`YYYY-MM-DD`) is set for `closed_day` only; `unknown` has both null. */
export interface Moved { kind: MovedKind; at: string | null; day: string | null }
export interface BoardFile { name: string; label: string; present: boolean }
export interface BoardLink { ref: string; relation: string; stage: Stage | 'unknown'; proposed: boolean }
export interface BoardMissing { name: string; folder: string; kind: Exclude<FolderKind, 'present'> }
export interface WaitingRow {
  kind: 'review' | 'merge' | 'answer' | 'approval'; label: string; project: string; folder: string; color: number;
  ref: string | null; title: string; time: string | null; age: string | null;
  /** The first 8 characters of a question's `sync_id`; null on the other kinds. */
  id: string | null;
  /** What an approval row shows in the side panel (the record's point, packet and `subject`); null on the other kinds. */
  approval: { point: string; packet: string; text: string; url: string; files: BoardFile[]; notes: string[] } | null;
}
export interface BoardData { generated_at: string; projects: BoardProject[]; beads: BoardBead[]; waiting: WaitingRow[]; older_questions: WaitingRow[]; faults: string[]; missing: BoardMissing[] }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const errCode = (e: unknown): string => ((e as NodeJS.ErrnoException)?.code ?? '');

/** Eight fixed hues; the index of a project is a hash of its folder path, so it never changes between answers. */
export function colorIndex(folder: string): number {
  return createHash('sha256').update(folder).digest()[0] % 8;
}

const timeMs = (t: unknown): number | null => {
  const s = str(t);
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
};

/** `0m`..`59m`, `1h`..`23h`, `1d`...: the floor of the time since `time`; a time after `now` reads `0m`; null for a missing or unreadable time. */
export function ageText(time: string | null, now: Date): string | null {
  const ms = timeMs(time);
  if (ms === null) return null;
  const minutes = Math.max(0, Math.floor((now.getTime() - ms) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/**
 * The template set a project's verdicts are read with: its own `pr-templates` folder when it exists, else the shipped set,
 * each passed through `checkTemplateSet` (a set with problems gives none). Unlike `activeTemplateSet` it asks git nothing.
 */
export function chooseSet(projectRoot: string): TemplateSet | null {
  try {
    const projDir = join(projectRoot, PROJECT_TEMPLATES_REL);
    const loaded = existsSync(projDir) ? loadTemplateSet(projDir, 'project') : loadTemplateSet(shippedTemplatesDir(), 'shipped');
    if (!loaded.set) return null;
    return checkTemplateSet(loaded.set, effectiveModes(loaded.set)).problems.length === 0 ? loaded.set : null;
  } catch { return null; }
}

export interface Item { attachment_refs: string[]; bead_links: string[]; sync_id: string; category: string; ref: string; status: string; priority: string; blocked_by: string[]; summary: string; content: string; tags: string[]; lifecycle: string; created_at: string; updated_at: string; version: number }
export interface Pkt {
  id: string; dir: string; bead_ref: string; title: string; branch: string; target: string; updated_ms: number | null; created_at: string;
  change_url: string; opened_at: string; urgent: boolean; handed_at: string; handed_packet: string; handed_diff: string;
  /** The last ready hand-over (`handed_over.ready`): its time and diff hash; with the head and draft flag of the last recorded export (null when an older packet lacks them). */
  ready_at: string; ready_diff: string; handed_head: string; handed_draft: boolean | null;
  review: { packet_hash: string; diff_hash: string } | null;
  /** Task id -> tick time in ms (null when unreadable), from `packet.json` `ticks`. */
  ticks: Map<string, number | null>;
}
export interface ProjectState { project: BoardProject; kgDir: string; beads: Map<string, Item>; steps: Map<string, Item[]>; packets: Map<string, Pkt>; allPackets: Pkt[]; questions: Item[]; approvals: ApprovalRow[]; approvalFaults: string[]; markers: { ref: string; ms: number | null }[]; set: TemplateSet | null }
interface ApprovalRow { id: string; point: string; work: string; bead: string; packet: string; asked_at: string; text: string; url: string }
/** `stale`: refs whose ready hand-over no longer matches the branch. `freshTimedOut`: the budget ran out in the freshness checks (merge state is then known). */
interface GitInfo { remote: string | null; merged: Set<string>; mergedAt: Map<string, Moved>; stale: Set<string>; timedOut: boolean; freshTimedOut: boolean }

function toItem(f: Obj): Item {
  return {
    attachment_refs: strList(f.attachment_refs), bead_links: strList(f.bead_links), sync_id: str(f.sync_id), category: str(f.category), ref: str(f.issue_ref), status: str(f.issue_status), priority: str(f.issue_priority),
    blocked_by: strList(f.blocked_by), summary: str(f.summary), content: str(f.content), tags: strList(f.tags), lifecycle: str(f.lifecycle),
    created_at: str(f.created_at), updated_at: str(f.updated_at), version: Number(f.version ?? 0) || 0,
  };
}

/** Of several live items with one ref the latest `updated_at` wins, then the higher `version`. */
function newer(a: Item, b: Item): boolean {
  const ta = timeMs(a.updated_at) ?? -Infinity;
  const tb = timeMs(b.updated_at) ?? -Infinity;
  return ta !== tb ? ta > tb : a.version > b.version;
}

function toPacket(id: string, dir: string, raw: unknown): Pkt | null {
  if (!isObj(raw) || !isObj(raw.bead) || !str(raw.bead.ref)) return null;
  const change = isObj(raw.change) ? raw.change : {};
  const handed = isObj(raw.handed_over) ? raw.handed_over : {};
  const ready = isObj(handed.ready) ? handed.ready : {};
  const review = isObj(raw.review) ? { packet_hash: str(raw.review.packet_hash), diff_hash: str(raw.review.diff_hash) } : null;
  return {
    id, dir, bead_ref: str(raw.bead.ref), title: str(raw.title), branch: str(raw.branch), target: str(raw.target), updated_ms: timeMs(raw.updated_at), created_at: str(raw.created_at),
    change_url: str(change.url), opened_at: str(change.opened_at), urgent: isObj(raw.urgent), handed_at: str(handed.at),
    handed_packet: str(handed.packet_hash), handed_diff: str(handed.diff_hash), review,
    ready_at: str(ready.at), ready_diff: str(ready.diff_hash), handed_head: str(handed.head), handed_draft: typeof handed.draft === 'boolean' ? handed.draft : null,
    ticks: new Map(isObj(raw.ticks) ? Object.entries(raw.ticks).map(([t, v]): [string, number | null] => [t, isObj(v) ? timeMs(v.at) : null]) : []),
  };
}

/** The packet that speaks for a bead: latest `updated_at`, ties by id ascending, a missing or unreadable time last. */
function pickPacket(a: Pkt | undefined, b: Pkt): Pkt {
  if (!a) return b;
  const ta = a.updated_ms ?? -Infinity;
  const tb = b.updated_ms ?? -Infinity;
  if (ta !== tb) return ta > tb ? a : b;
  return a.id <= b.id ? a : b;
}

const APPROVAL_FILE = /^([0-9a-f]{8})\.json$/;

/** The pending approval records of a project (`state/approvals/<8 hex>.json`, schema `kg-approval/1`); a file that does not parse is a fault line. */
function readApprovals(name: string, kgDir: string): { rows: ApprovalRow[]; faults: string[] } {
  const dir = join(kgDir, 'state', 'approvals');
  const rows: ApprovalRow[] = [];
  const faults: string[] = [];
  let names: string[] = [];
  try { names = readdirSync(dir); } catch (e) { if (errCode(e) !== 'ENOENT') faults.push(`${name}: ${dir}: ${reason(e)}`); return { rows, faults }; }
  for (const file of names) {
    const m = APPROVAL_FILE.exec(file);
    if (!m) continue;
    let r: unknown;
    try { r = JSON.parse(readFileSync(join(dir, file), 'utf-8')); } catch (e) { faults.push(`${name}: ${join(dir, file)}: ${reason(e)}`); continue; }
    if (!isObj(r) || r.schema !== 'kg-approval/1' || r.id !== m[1] || r.status !== 'pending') continue;
    const subject = isObj(r.subject) ? r.subject : {};
    rows.push({ id: m[1], point: str(r.kind), work: str(r.work), bead: str(r.bead), packet: str(r.packet), asked_at: str(r.asked_at), text: str(subject.text), url: str(subject.url) });
  }
  return { rows, faults };
}

export type ProjectRead = { state: ProjectState } | { missing: BoardMissing } | { fault: string };

export function readProject(name: string, folder: string, id: string): ProjectRead {
  const kgDir = join(folder, '.knowledge-graph');
  let kind: FolderKind;
  try { kind = classifyFolder(folder); }
  catch (e) { return { fault: `${name}: ${reason(e)}` }; }
  if (kind !== 'present') return { missing: { name, folder, kind } };
  try {
    const superseded = supersededIds(kgDir);
    const beads = new Map<string, Item>();
    const stepList = new Map<string, Map<string, Item>>();
    const questions: Item[] = [];
    for (const f of readJsonDir(join(kgDir, 'sync', 'chunks'))) {
      const item = toItem(f);
      if (!isLiveItem(item, superseded)) continue;
      if (item.category === 'question') { questions.push(item); continue; }
      if (item.category !== 'issue' || !item.ref) continue;
      const slash = item.ref.indexOf('/');
      if (slash === -1) { const cur = beads.get(item.ref); if (!cur || newer(item, cur)) beads.set(item.ref, item); continue; }
      const parent = item.ref.slice(0, slash);
      const group = stepList.get(parent) ?? new Map<string, Item>();
      const cur = group.get(item.ref);
      if (!cur || newer(item, cur)) group.set(item.ref, item);
      stepList.set(parent, group);
    }
    const steps = new Map<string, Item[]>();
    for (const [parent, group] of stepList) steps.set(parent, [...group.values()]);
    const packets = new Map<string, Pkt>();
    const allPackets: Pkt[] = []; // every readable packet: the cards show the one saved last per bead, the last-work time counts all of them
    for (const entry of listPackets(kgDir)) {
      const p = entry.packet ? toPacket(entry.id, entry.dir, entry.packet) : null;
      if (p) { allPackets.push(p); packets.set(p.bead_ref, pickPacket(packets.get(p.bead_ref), p)); }
    }
    const markers = readJsonDir(join(kgDir, 'state', 'steps')).map(m => ({ ref: str(m.ref), ms: timeMs(m.at) })).filter(m => m.ref);
    const project: BoardProject = { name, folder, id, color: colorIndex(folder), git_timed_out: false, last_work: null, active: false };
    const approvals = readApprovals(name, kgDir);
    return { state: { project, kgDir, beads, steps, packets, allPackets, questions, approvals: approvals.rows, approvalFaults: approvals.faults, markers, set: chooseSet(folder) } };
  } catch (e) { return { fault: `${name}: ${reason(e)}` }; }
}

interface GitRun { code: number | null; stdout: string }
/** `callMs`: a limit for each call alone, set only when the project has no budget (test-only switch): the 30 s every KG git call has. */
interface Budget { aborted: boolean; stop: Set<() => void>; callMs?: number }
const GIT_CALL_SAFETY_MS = 30_000;

/**
 * One read-only git call in the project's folder: `-c gc.auto=0` first and `GIT_OPTIONAL_LOCKS=0`, so nothing is written
 * (no auto gc, no index refresh). It settles when the child exits or the project's budget aborts it; the child runs in its
 * own process group so the abort also stops what a wrapper started, and the answer never waits for a pipe an orphan holds open.
 */
function runGit(folder: string, args: string[], budget: Budget, input?: string): Promise<GitRun> {
  return new Promise(resolve => {
    if (budget.aborted) { resolve({ code: null, stdout: '' }); return; }
    const child = spawn(gitBin(), ['-c', 'gc.auto=0', ...args], { cwd: folder, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'], detached: true });
    let out = '';
    let settled = false;
    const finish = (r: GitRun): void => { if (settled) return; settled = true; clearTimeout(callTimer); budget.stop.delete(abort); resolve(r); };
    const abort = (): void => {
      try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
      child.stdout?.destroy();
      finish({ code: null, stdout: '' });
    };
    budget.stop.add(abort);
    const callTimer = budget.callMs === undefined ? undefined : setTimeout(abort, budget.callMs);
    if (input !== undefined) { child.stdin?.on('error', () => { /* the child was killed or ended before it read everything */ }); child.stdin?.end(input); }
    child.stdout?.on('data', (c: Buffer) => { out += c.toString(); });
    child.on('error', () => finish({ code: null, stdout: '' }));
    child.on('close', code => finish({ code, stdout: out }));
  });
}

/**
 * Git of one project inside one budget, with a number of calls that does not grow with its open changes: its remote address; one
 * `cat-file --batch-check` that resolves every name the step needs (each open change's commit, the remote copy and the local copy of
 * each target, the branch tip of each ready change); one `rev-list <commits> --not <target ids>` per target, where a commit that is
 * not listed is in the remote copy or the local target (merged); then, for each open change with a ready hand-over that is not
 * merged, whether the branch still carries the handed-over difference (Epic knowle-g6sa315). The freshness checks come last, so a
 * budget that runs out costs them first and keeps the merge state.
 */
async function gitProject(s: ProjectState, budgetMs: number | undefined): Promise<GitInfo> {
  const info: GitInfo = { remote: null, merged: new Set(), mergedAt: new Map(), stale: new Set(), timedOut: false, freshTimedOut: false };
  const budget: Budget = { aborted: false, stop: new Set(), ...(budgetMs === undefined ? { callMs: GIT_CALL_SAFETY_MS } : {}) };
  let expired = false;
  let mergeChecksDone = false;
  // The budget starts here, when the project gets its place in the pool, not while it waits for one. No budget: no timer (test-only switch).
  const timer = budgetMs === undefined ? undefined : setTimeout(() => { budget.aborted = true; expired = true; for (const stop of [...budget.stop]) stop(); }, budgetMs);
  try {
    let remoteName = 'origin';
    try { const v = getSetting(loadSettings({ projectRoot: s.project.folder }), 'pr.remote'); if (typeof v === 'string' && v) remoteName = v; } catch { /* default */ }
    const cfg = await runGit(s.project.folder, ['config', '--get', `remote.${remoteName}.url`], budget);
    info.remote = cfg.code === 0 && cfg.stdout.trim() ? cfg.stdout.trim() : null;
    const open: [string, Pkt][] = [];
    for (const [ref, pkt] of s.packets) {
      const bead = s.beads.get(ref);
      if (bead?.status === 'closed' || !pkt.change_url || !pkt.branch || !pkt.target || otherRepo(pkt.change_url, info.remote)) continue;
      open.push([ref, pkt]);
    }
    // The commit is the hand-over head (else the branch); it counts as merged when it is in the remote-tracking target or in the local one.
    // No fetch: the board only reads what a fetch or a push already left in the repository.
    const remoteRef = (t: string): string => `refs/remotes/${remoteName}/${t}`;
    const localRef = (t: string): string => `refs/heads/${t}`;
    const tipRef = (pkt: Pkt): string => `refs/heads/${pkt.branch}`;
    const isReady = (pkt: Pkt): boolean => !!(pkt.ready_at && pkt.ready_diff);
    const ids = new Map<string, string>();
    if (open.length > 0) {
      const names = new Set<string>();
      for (const [, pkt] of open) {
        names.add(pkt.handed_head || pkt.branch); names.add(remoteRef(pkt.target)); names.add(localRef(pkt.target));
        if (isReady(pkt)) names.add(tipRef(pkt));
      }
      const list = [...names];
      const batch = await runGit(s.project.folder, ['cat-file', '--batch-check'], budget, list.map(n => `${n}^{commit}\n`).join(''));
      const answers = batch.stdout.split('\n').slice(0, -1);
      // one answer line per name, in order; `<id> commit <size>` is a commit, anything else (missing, ambiguous) is unknown. A short answer (a killed child) resolves nothing.
      if (batch.code === 0 && answers.length === list.length) {
        answers.forEach((line, i) => { const m = /^([0-9a-f]{40,64}) commit\b/.exec(line); if (m) ids.set(list[i], m[1]); });
      }
      const targets = new Set(open.map(([, pkt]) => pkt.target));
      for (const target of targets) {
        const group = open.filter(([, pkt]) => pkt.target === target).map(([ref, pkt]) => ({ ref, id: ids.get(pkt.handed_head || pkt.branch) })).filter((c): c is { ref: string; id: string } => !!c.id);
        const targetIds = [...new Set([ids.get(remoteRef(target)), ids.get(localRef(target))].filter((x): x is string => !!x))];
        if (group.length === 0 || targetIds.length === 0) continue;
        const unlisted = await runGit(s.project.folder, ['rev-list', ...new Set(group.map(c => c.id)), '--not', ...targetIds], budget);
        if (unlisted.code !== 0) continue;
        const stillOut = new Set(unlisted.stdout.split('\n').filter(Boolean));
        for (const c of group) if (!stillOut.has(c.id)) info.merged.add(c.ref);
      }
    }
    mergeChecksDone = !expired;
    // One more call per target with a merged bead: its history with parents and times, to find when each commit reached it.
    for (const target of new Set(open.filter(([ref]) => info.merged.has(ref)).map(([, pkt]) => pkt.target))) {
      const tips = [ids.get(remoteRef(target)), ids.get(localRef(target))].filter((x): x is string => !!x);
      const log = await runGit(s.project.folder, ['rev-list', '--parents', '--timestamp', '--max-count=5000', ...new Set(tips)], budget);
      if (log.code !== 0) continue;
      const commits = new Map(log.stdout.split('\n').filter(Boolean).map(l => { const [seconds, id, ...parents] = l.split(' '); return [id, { ms: Number(seconds) * 1000, parents }] as const; }));
      for (const [ref, pkt] of open) {
        const id = pkt.target === target && info.merged.has(ref) ? ids.get(pkt.handed_head || pkt.branch) : undefined;
        if (!id) continue;
        for (const tip of tips) {
          const found = mergeTime(commits, tip, id);
          if (found) { info.mergedAt.set(ref, found); break; }
        }
      }
    }
    const asGit = async (args: string[]): Promise<GitResult> => { const r = await runGit(s.project.folder, args, budget); return { status: r.code ?? 1, stdout: r.stdout, stderr: '' }; };
    for (const [ref, pkt] of s.packets) {
      if (budget.aborted) break;
      const bead = s.beads.get(ref);
      if (bead?.status === 'closed' || !pkt.change_url || !pkt.ready_at || !pkt.ready_diff || !pkt.branch || !pkt.target || otherRepo(pkt.change_url, info.remote) || info.merged.has(ref)) continue;
      const tipId = ids.get(tipRef(pkt));
      if (!tipId) continue; // no such branch, or the lookup did not finish: not marked
      if (pkt.handed_draft === false && pkt.handed_head && tipId === pkt.handed_head) continue; // the last export was the ready one and the tip is its head
      try { if ((await diffHashAsync(asGit, remoteName, pkt.target, { head: pkt.branch })).hash !== pkt.ready_diff) info.stale.add(ref); } catch { /* a git call failed: not marked */ } // plain-diff-hash: the board skips merged packets and measures the branch tip
    }
  } finally { clearTimeout(timer); }
  if (expired && !mergeChecksDone) { info.timedOut = true; info.remote = null; info.merged.clear(); }
  else if (expired) { info.freshTimedOut = true; info.stale.clear(); }
  return info;
}

/**
 * When commit `id` reached `tip`, read from the chain of the tip's first parents: on the chain itself, its own time
 * (`last_commit`); else the time of the oldest merge of the chain whose other parent reaches it through first parents
 * (`merged`). Null for every other shape, and for a commit that is not listed: the history does not say when it was merged.
 */
function mergeTime(commits: Map<string, { ms: number; parents: string[] }>, tip: string, id: string): Moved | null {
  if (!commits.has(id)) return null; // beyond the listed history: a later branch that forked from it would give that branch's merge
  const chain = new Set<string>();
  for (let c: string | undefined = tip; c && commits.has(c); c = commits.get(c)!.parents[0]) chain.add(c);
  if (chain.has(id)) return movedAt('last_commit', commits.get(id)!.ms);
  let merged: number | null = null;
  for (const c of chain) { // newest first, so the last one found is the oldest
    const { ms, parents } = commits.get(c)!;
    for (const side of parents.slice(1)) for (let x: string | undefined = side; x && !chain.has(x); x = commits.get(x)?.parents[0]) if (x === id) merged = ms;
  }
  return merged === null ? null : movedAt('merged', merged);
}

/**
 * The git budget of one project: `opts.gitTimeoutMs`, else `BOARD_GIT_MS`; undefined (no budget at all) under the test-only
 * `KG_PUSH_NO_DEADLINE=1` (the switch of the KG push, consult-push.ts) when the caller sets none, so a check of what the board
 * shows cannot fail on the speed of git. The default is unchanged.
 */
const gitBudgetMs = (opts: BoardOptions): number | undefined =>
  opts.gitTimeoutMs ?? (process.env.KG_PUSH_NO_DEADLINE === '1' ? undefined : BOARD_GIT_MS);

/** The git step of every project, at most BOARD_GIT_PARALLEL projects at a time; one project's trouble never touches another's. */
async function gitStep(states: ProjectState[], opts: BoardOptions): Promise<Map<string, GitInfo>> {
  const infos: GitInfo[] = new Array(states.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let i = next++; i < states.length; i = next++) infos[i] = await gitProject(states[i], gitBudgetMs(opts));
  };
  await Promise.all(Array.from({ length: Math.min(BOARD_GIT_PARALLEL, states.length) }, worker));
  return new Map(states.map((s, i) => [s.project.folder, infos[i]]));
}

/** A change address counts as the project's own repository unless both it and the remote name a repository and they differ. */
function otherRepo(url: string, remote: string | null): string | null {
  if (!url || !remote) return null;
  const ref = parseChangeRef(url);
  if (!ref || !ref.repo) return null;
  return ref.repo === repoPath(remote) ? null : ref.repo;
}

function closedByLine(content: string): string | null {
  const lines = content.split('\n').map(l => l.trim()).filter(l => l.startsWith('Closed by '));
  return lines.length ? lines[lines.length - 1] : null;
}

/** A question's label: its summary, else the first line of its content (cut at 200 characters), else "Untitled question". */
function questionLabel(q: Item): string {
  const first = q.content.split('\n').map(l => l.trim()).find(l => l !== '') ?? '';
  const text = q.summary.trim() || first;
  if (!text) return 'Untitled question';
  return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

const refOrder = (a: { ref: string }, b: { ref: string }): number => a.ref.localeCompare(b.ref, 'en', { numeric: true });

function verdictOf(s: ProjectState, reviews: () => ReviewRecord[], kind: 'epic' | 'output', text: string | null, epic?: { title: string; description: string } | null): Verdict {
  if (!s.set || text === null) return 'none';
  const roles = s.set.roles[s.set.set.bead];
  const status = (kind === 'epic' && epic ? currentEpicRecord(s.kgDir, roles, epic.title, epic.description, reviews()) : currentRecord(s.kgDir, kind, text))?.status;
  return status === 'pass' || status === 'needs_review' || status === 'fail' ? status : 'none';
}

const STATE_OF: Record<Exclude<CheckStatus, 'missing'>, ApprovalState> = { pass: 'approved', pending: 'waiting', rejected: 'rejected', stale: 'changed' };

/** Who decides each point in this project; settings that do not load count as the built-in defaults. */
function approvers(folder: string): (point: ApprovalPoint) => 'agent' | 'owner' {
  try { const settings = loadSettings({ projectRoot: folder }); return point => approvalWho(settings, point); }
  catch { return point => PR_DEFAULTS.approvals[point]; }
}

/**
 * The owner's answer for one point of one bead, judged by the gate's own rule over the project's records. `text` is today's
 * text of the point, or null when it cannot be read here; `elsewhere` says the packet was built on another machine.
 */
function approvalState(records: ApprovalRecord[], point: ApprovalPoint, work: string, hash: string | null, urgent: boolean, elsewhere: boolean): BoardApproval {
  if (hash === null) return { state: 'unknown', reason: '' };
  const c = judgeApproval(records, point, work, hash);
  if (c.status === 'missing') return { state: urgent ? 'urgent' : elsewhere ? 'unknown' : 'not_asked', reason: '' };
  return { state: STATE_OF[c.status], reason: c.status === 'rejected' ? c.record?.reason ?? '' : '' };
}

const QUESTION_RECENT_MS = 30 * 24 * 60 * 60 * 1000;

const UNKNOWN_MOVE: Moved = { kind: 'unknown', at: null, day: null };
const movedAt = (kind: MovedKind, ms: number | null): Moved => (ms === null ? UNKNOWN_MOVE : { kind, at: new Date(ms).toISOString(), day: null });
const latest = (times: (number | null)[]): number | null => { const known = times.filter((t): t is number => t !== null); return known.length ? Math.max(...known) : null; };
const earliest = (times: (number | null)[]): number | null => { const known = times.filter((t): t is number => t !== null); return known.length ? Math.min(...known) : null; };

/** One entry per run file of a packet: its modification time, null when it cannot be read. */
function runTimes(pkt: Pkt): (number | null)[] {
  try {
    return readdirSync(join(pkt.dir, 'runs')).filter(name => name.endsWith('.json')).map(name => {
      try { return statSync(join(pkt.dir, 'runs', name)).mtimeMs; } catch { return null; /* gone between listing and stat */ }
    });
  } catch { return []; /* no runs folder */ }
}
const packetMarkers = (s: ProjectState, pkt: Pkt): (number | null)[] => s.markers.filter(m => m.ref.startsWith(`${pkt.bead_ref}/${pkt.id}/`)).map(m => m.ms);

interface Start { kind: 'started' | 'started_saved'; ms: number }
/**
 * The first sign of work on record: a tick or run file of the shown packet or a tick of a `live` step in another one, else a
 * finished step bead (`live`: not dropped), else a step marker. `ticked` holds the ticks of every packet, by step ref.
 */
function firstStart(s: ProjectState, pkt: Pkt | null, live: Item[], ticked: Map<string, number | null>): Start | null {
  const done = earliest([...(pkt ? [...pkt.ticks.values(), ...runTimes(pkt)] : []), ...live.map(x => ticked.get(x.ref) ?? null)]);
  if (done !== null) return { kind: 'started', ms: done };
  const saved = earliest(live.filter(x => x.status === 'closed').map(x => timeMs(x.updated_at)));
  if (saved !== null) return { kind: 'started_saved', ms: saved };
  const marked = pkt ? earliest(packetMarkers(s, pkt)) : null;
  return marked === null ? null : { kind: 'started', ms: marked };
}

/** The tag `issue_close` writes (`CLOSED_AT_PREFIX` in tools/issue.ts, not imported: it would pull in the storage side). */
const CLOSED_AT = 'closed-at:';
/** A closed bead: its `closed-at:` tag (the latest), else the closing line's day with the last save, else the last save. */
function closedMove(item: Item): Moved {
  const tagged = item.tags.filter(t => t.startsWith(CLOSED_AT)).map(t => timeMs(t.slice(CLOSED_AT.length))).filter((t): t is number => t !== null);
  if (tagged.length) return movedAt('closed', Math.max(...tagged));
  const day = /^Closed by .*? on (\d{4}-\d{2}-\d{2})\b/.exec(closedByLine(item.content) ?? '')?.[1];
  const saved = timeMs(item.updated_at);
  if (!day) return movedAt('changed', saved);
  return saved !== null && new Date(saved).toISOString().startsWith(day) ? movedAt('closed_saved', saved) : { kind: 'closed_day', at: null, day };
}

/** Signs of work on a packet, read from files only: tick times, the modification time of each `runs/*.json`, step markers of this packet. */
function packetSignals(s: ProjectState, pkt: Pkt): number[] {
  const times: number[] = [];
  let any = pkt.ticks.size > 0;
  for (const ms of pkt.ticks.values()) if (ms !== null) times.push(ms);
  for (const ms of [...runTimes(pkt), ...packetMarkers(s, pkt)]) { any = true; if (ms !== null) times.push(ms); }
  return any ? (times.length ? times : [NaN]) : [];
}

const FILE_LABELS: Record<string, string> = { EPIC: 'Epic', OUTPUT: 'Output contract', TODO: 'Task file', EVIDENCE: 'Proof file', VALIDATION: 'Validation', ACCOUNT: 'Account' };
export const fileLabel = (name: string): string => FILE_LABELS[name] ?? `${name}.md`;

/** The names a bead's panel offers, in order: the set's bead file, then (packet folder here) its other files and its validation file. A broken set offers the Epic as `EPIC`. */
export function offeredNames(set: TemplateSet | null): { epic: string; packetFiles: string[] } {
  if (!set) return { epic: 'EPIC', packetFiles: [] };
  return { epic: set.set.bead, packetFiles: [...set.set.files.filter(n => n !== set.set.bead), set.set.validation_file] };
}

/** One line per packet the step beads of a bead name (`<bead>/<packet>/<task>`), in name order; `No packet yet.` when there is no step bead. */
function packetNotes(steps: Item[]): string[] {
  const byPacket = new Map<string, Item[]>();
  for (const x of steps) {
    const first = x.ref.indexOf('/'); const last = x.ref.lastIndexOf('/');
    if (last <= first) continue;
    const name = x.ref.slice(first + 1, last);
    byPacket.set(name, [...(byPacket.get(name) ?? []), x]);
  }
  if (byPacket.size === 0) return ['No packet yet.'];
  return [...byPacket.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map(name =>
    byPacket.get(name)!.every(x => x.tags.includes('pr-step-dropped')) ? `Packet ${name} was dropped.` : `Packet ${name}: its files are on the machine that built it.`);
}

function filesOf(s: ProjectState, item: Item | null, pkt: Pkt | null): BoardFile[] {
  const names = offeredNames(s.set);
  const files: BoardFile[] = [{ name: names.epic, label: fileLabel(names.epic), present: !!item && item.content.trim() !== '' }];
  if (!pkt) return files;
  let have = new Set<string>();
  try { have = new Set(readdirSync(pkt.dir)); } catch { /* an unreadable packet folder lists every file as not written */ }
  for (const n of names.packetFiles) files.push({ name: n, label: fileLabel(n), present: have.has(`${n}.md`) });
  return files;
}

/**
 * The Files list of an approval panel: what the bead's own panel lists (`filesOf`, `packetNotes`), nothing when the question
 * names no bead (release). A question naming another packet than the one the panel uses gets the Epic only, so no link opens
 * another packet's file. A handover question of the panel's packet also lists the account, which `/view` opens.
 */
function approvalList(s: ProjectState, a: ApprovalRow): { files: BoardFile[]; notes: string[] } {
  if (!a.bead) return { files: [], notes: [] };
  const item = s.beads.get(a.bead) ?? null;
  const pkt = s.packets.get(a.bead) ?? null;
  if (pkt && a.packet && pkt.id !== a.packet) return { files: filesOf(s, item, null), notes: [`Packet ${a.packet}: this board opens the files of another packet of this bead.`] };
  const files = filesOf(s, item, pkt);
  const account = s.set?.set.account;
  if (a.point === 'handover' && account && pkt?.id === a.packet) files.push({ name: account, label: fileLabel(account), present: existsSync(join(pkt.dir, `${account}.md`)) });
  return { files, notes: pkt ? [] : packetNotes(s.steps.get(a.bead) ?? []) };
}

function buildProject(s: ProjectState, git: GitInfo, now: Date, beads: BoardBead[], waiting: WaitingRow[], older: WaitingRow[]): void {
  const p = s.project;
  const base = { project: p.name, folder: p.folder, color: p.color };
  const push = (r: Omit<WaitingRow, 'project' | 'folder' | 'color' | 'age' | 'id' | 'approval'> & { id?: string; approval?: WaitingRow['approval'] }, into: WaitingRow[] = waiting): void => {
    const ms = timeMs(r.time);
    const time = ms === null ? null : r.time;
    into.push({ ...base, id: null, approval: null, ...r, time, age: ageText(time, now) });
  };
  const who = approvers(s.project.folder);
  // the Epic verdicts of this answer share one read of the review records, made only when an open bead needs it
  let reviewList: ReviewRecord[] | undefined;
  const reviews = (): ReviewRecord[] => (reviewList ??= listRecords(s.kgDir));
  const records = listApprovals(s.kgDir);
  const mine: BoardBead[] = [];
  const starts = new Map<string, Start>(); // every bead's, whatever its stage: a parent needs its parts'
  // by step ref: a tick belongs to the packet that made it, and task ids repeat in other packets
  const ticked = new Map<string, number | null>(s.allPackets.flatMap(k => [...k.ticks].map(([t, ms]) => [`${k.bead_ref}/${k.id}/${t}`, ms] as const)));
  // a tick made while no daemon of the project runs leaves the step bead open
  const isDone = (x: Item): boolean => x.status === 'closed' || ticked.has(x.ref);
  const refs = new Set<string>([...s.beads.keys(), ...s.packets.keys()]);
  for (const ref of refs) {
    const item = s.beads.get(ref) ?? null;
    const pkt = s.packets.get(ref) ?? null;
    const closed = item?.status === 'closed';
    const split = item ? splitBeadContent(withoutCloseNotes(item.content)) : null;
    const title = (split?.title || item?.summary || pkt?.title || '').trim() || ref;
    const allSteps = s.steps.get(ref) ?? [];
    const live = allSteps.filter(x => !x.tags.includes('pr-step-dropped'));
    const kDone = live.filter(isDone).length;
    const signals = pkt ? packetSignals(s, pkt) : [];
    const building = signals.length > 0 || live.some(isDone);
    const repo = pkt ? otherRepo(pkt.change_url, git.remote) : null;
    const merged = !!pkt && !!pkt.change_url && !repo && git.merged.has(ref);
    let stage: Stage;
    if (closed) stage = 'closed';
    else if (merged) stage = 'merged';
    else if (pkt && pkt.change_url && pkt.ready_at && !git.stale.has(ref)) stage = 'change_open';
    else if (building) stage = 'building';
    else if (pkt || allSteps.length > 0) stage = 'planned';
    else stage = 'open';
    const start = firstStart(s, pkt, live, ticked);
    if (start) starts.set(ref, start);
    const moved = stage === 'closed' ? closedMove(item!)
      : stage === 'merged' ? git.mergedAt.get(ref) ?? UNKNOWN_MOVE
      : stage === 'change_open' ? movedAt('ready', latest([timeMs(pkt!.ready_at), timeMs(pkt!.opened_at)]))
      : stage === 'building' ? (start ? movedAt(start.kind, start.ms) : UNKNOWN_MOVE)
      : stage === 'planned' ? movedAt('planned', pkt ? timeMs(pkt.created_at) : earliest(allSteps.map(x => timeMs(x.created_at))))
      : movedAt('created', timeMs(item?.created_at));
    const blockedBy: { ref: string; status: string }[] = [];
    let blocked = false;
    for (const b of item?.blocked_by ?? []) {
      const dep = b.includes('/') ? undefined : s.beads.get(b);
      if (!dep) continue;
      blockedBy.push({ ref: b, status: dep.status });
      if (dep.status !== 'closed') blocked = true;
    }
    if (item?.status === 'blocked') blocked = true;
    if (closed) blocked = false;
    let reviewState: ReviewState | null = null;
    if (pkt?.urgent && pkt.handed_at) {
      if (!pkt.review) reviewState = 'waiting';
      else reviewState = pkt.review.packet_hash === pkt.handed_packet && pkt.review.diff_hash === pkt.handed_diff ? 'reviewed' : 'review covers an older hand-over';
    }
    const epic = !closed && item && split ? epicTextOf(s, split) : null;
    const outFile = s.set ? fileDeclaring(s.set, 'requirements') : null;
    let outText: string | null = null;
    if (!closed && pkt && outFile) { try { outText = readFileSync(join(pkt.dir, `${outFile}.md`), 'utf-8'); } catch { outText = null; } }
    const stamps = signals.filter(x => !Number.isNaN(x));
    const roles = s.set?.roles[s.set.set.bead];
    const epicApproval = closed || who('epic') === 'agent' ? null
      : approvalState(records, 'epic', ref, split && roles ? epicSubject(roles, split.title, split.description).hash : null, !!pkt?.urgent, !pkt && live.length > 0);
    // an output contract that is not written yet has the hash of no text: `missing` stays "not asked", an answer to older text reads as changed
    const outputApproval = closed || !pkt || who('output') === 'agent' ? null
      : approvalState(records, 'output', pkt.id, s.set ? outputSubject(outText ?? '').hash : null, pkt.urgent, false);
    mine.push({
      ...base, ref, title, priority: item ? item.priority || null : null, stage,
      k: stage === 'building' && live.length > 0 ? kDone : null, n: stage === 'building' && live.length > 0 ? live.length : null, blocked, marked_blocked: item?.status === 'blocked' && !closed, blocked_by: blockedBy,
      packet: pkt ? { id: pkt.id, branch: pkt.branch, target: pkt.target } : null,
      steps: live.map(x => ({ ref: x.ref, summary: x.summary, closed: isDone(x) })).sort(refOrder),
      verdicts: { epic: verdictOf(s, reviews, 'epic', epic, split), output: verdictOf(s, reviews, 'output', outText) },
      approvals: { epic: epicApproval, output: outputApproval },
      change: pkt && pkt.change_url ? { url: pkt.change_url, href: /^https?:\/\//.test(pkt.change_url) ? pkt.change_url : null } : null,
      urgent: !!pkt?.urgent, review_state: reviewState, merge_unknown: p.git_timed_out && !!pkt?.change_url, not_in_sync: !item,
      closed_by: closed && item ? closedByLine(item.content) : null,
      last_activity: stage === 'building' && stamps.length ? new Date(Math.max(...stamps)).toISOString() : null,
      moved,
      parts: null, part_list: [], parents: [], links: [],
      files: filesOf(s, item, pkt), packet_notes: pkt ? [] : packetNotes(allSteps), review_links: !!s.set,
    });
    if (closed || !pkt) continue;
    if (pkt.urgent && pkt.handed_at && (!pkt.review || pkt.review.packet_hash !== pkt.handed_packet || pkt.review.diff_hash !== pkt.handed_diff)) {
      push({ kind: 'review', label: 'Review hand-over', ref, title, time: pkt.handed_at });
    }
    if (repo && !p.git_timed_out) push({ kind: 'merge', label: `Merge in ${repo}`, ref, title, time: pkt.opened_at });
  }
  for (const q of s.questions) {
    const ms = timeMs(q.created_at);
    const recent = ms === null || now.getTime() - ms <= QUESTION_RECENT_MS;
    push({ kind: 'answer', label: 'Answer', ref: null, title: questionLabel(q), time: q.created_at, id: q.sync_id.slice(0, 8) }, recent ? waiting : older);
  }
  for (const a of s.approvals) {
    const item = a.bead ? s.beads.get(a.bead) : undefined;
    const split = item ? splitBeadContent(item.content) : null;
    const sha = /^([^:]+):([0-9a-f]+)$/.exec(a.work);
    const title = (split?.title || item?.summary || '').trim() || a.packet || (a.point === 'release' && sha ? `${sha[1]} ${sha[2].slice(0, 7)}` : a.work);
    push({ kind: 'approval', label: `Approve ${a.point}`, ref: a.bead || null, title, time: a.asked_at, id: a.id, approval: { point: a.point, packet: a.packet, text: a.text, url: a.url, ...approvalList(s, a) } });
  }
  addPartsAndLinks(s, mine, starts);
  beads.push(...mine);
}

/** Second pass, once every bead of the project has its own stage: the parts line of a blocked-by list and the links seen from both sides. */
function addPartsAndLinks(s: ProjectState, mine: BoardBead[], starts: Map<string, Start>): void {
  const stageOf = new Map(mine.map(b => [b.ref, b.stage] as const));
  const movedOf = new Map(mine.map(b => [b.ref, b.moved] as const)); // first pass, like the stages
  const known = (ref: string): Stage | 'unknown' => (ref.includes('/') ? undefined : stageOf.get(ref)) ?? 'unknown';
  const links = new Map<string, BoardLink[]>();
  const addLink = (to: string, l: Omit<BoardLink, 'stage'>): void => {
    const list = links.get(to) ?? [];
    if (!list.some(x => x.ref === l.ref && x.relation === l.relation)) list.push({ ...l, stage: known(l.ref) });
    links.set(to, list);
  };
  for (const item of s.beads.values()) {
    for (const raw of item.bead_links) {
      const e = parseBeadLink(raw);
      if (!e || e.relation === 'rejected') continue;
      const proposed = isProposed(e);
      addLink(item.ref, { ref: e.other, relation: e.relation, proposed });
      addLink(e.other, { ref: item.ref, relation: flipRelation(e.relation), proposed });
    }
  }
  for (const b of mine) {
    const item = s.beads.get(b.ref);
    // a ref with a slash is a step of this bead (shown under Steps), never a part
    const list = [...new Set(item?.blocked_by ?? [])].filter(ref => !ref.includes('/')).map(ref => ({ ref, stage: known(ref) }));
    b.part_list = list;
    const counted = list.filter(x => x.stage !== 'unknown');
    b.parts = counted.length ? { n: counted.length, k: counted.filter(x => x.stage === 'closed').length, m: counted.filter(x => x.stage === 'building').length } : null;
    b.links = (links.get(b.ref) ?? []).sort((x, y) => x.ref.localeCompare(y.ref, 'en', { numeric: true }));
    // Epic knowle-g6sa315 D8: no packet and no step bead (dropped ones count) but counted parts: the stage of the parts, read from their first-pass stages
    if (b.stage !== 'open' || b.packet || (s.steps.get(b.ref)?.length ?? 0) > 0 || counted.length === 0) continue;
    const stages = counted.map(x => x.stage);
    if (stages.every(x => x === 'closed')) continue;
    if (stages.some(x => x === 'building' || x === 'change_open' || x === 'merged' || x === 'closed')) {
      b.stage = 'building';
      const first = counted.map(x => starts.get(x.ref)).filter((x): x is Start => !!x).sort((x, y) => x.ms - y.ms)[0];
      b.moved = first ? movedAt(first.kind, first.ms) : UNKNOWN_MOVE;
    } else if (stages.some(x => x === 'planned')) {
      b.stage = 'planned';
      b.moved = movedAt('planned', earliest(counted.filter(x => x.stage === 'planned').map(x => timeMs(movedOf.get(x.ref)?.at))));
    }
  }
  // parents: the beads whose part list names a bead, the one with the most counted parts first (the umbrella before a part that blocks another part)
  const byRef = new Map(mine.map(b => [b.ref, b] as const));
  const parentsOf = new Map<string, BoardBead[]>();
  for (const p of mine) for (const x of p.part_list) if (x.stage !== 'unknown' && x.ref !== p.ref) parentsOf.set(x.ref, [...(parentsOf.get(x.ref) ?? []), p]);
  for (const [ref, list] of parentsOf) {
    const b = byRef.get(ref);
    if (b) b.parents = list.sort((x, y) => (y.parts?.n ?? 0) - (x.parts?.n ?? 0) || refOrder(x, y)).map(x => x.ref);
  }
}

/** The newest sign of work of a project, in ms: bead and step times, packet times and what `packetSignals` finds; null when there is none. */
function lastWorkMs(s: ProjectState): number | null {
  const times: number[] = [];
  for (const item of s.beads.values()) { const t = timeMs(item.updated_at); if (t !== null) times.push(t); }
  for (const group of s.steps.values()) for (const item of group) { const t = timeMs(item.updated_at); if (t !== null) times.push(t); }
  for (const pkt of s.allPackets) {
    if (pkt.updated_ms !== null) times.push(pkt.updated_ms);
    for (const t of packetSignals(s, pkt)) if (!Number.isNaN(t)) times.push(t);
  }
  return times.length ? Math.max(...times) : null;
}

function epicTextOf(s: ProjectState, split: { title: string; description: string }): string | null {
  const roles = s.set?.roles[s.set.set.bead];
  return roles ? epicText(roles, split.title, split.description) : null;
}

const PRIORITY = ['p0', 'p1', 'p2', 'p3'];
const rank = (p: string | null): number => { const i = p ? PRIORITY.indexOf(p) : -1; return i === -1 ? PRIORITY.length : i; };

/** The machine's project list as the board reads it: `<home>/.knowledge-graph/registry.json`; a broken file is a fault line, a missing one is an empty list. */
export function readRegistryEntries(home?: string): { entries: { name: string; folder: string; id: string }[]; faults: string[] } {
  const registryFile = join(home ?? homedir(), '.knowledge-graph', 'registry.json');
  const faults: string[] = [];
  const entries: { name: string; folder: string; id: string }[] = [];
  let raw: string | null = null;
  try { raw = readFileSync(registryFile, 'utf-8'); }
  catch (e) { if (errCode(e) !== 'ENOENT') faults.push(`${registryFile}: ${reason(e)}`); }
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isObj(parsed) || !isObj(parsed.projects)) faults.push(`${registryFile}: "projects" is not an object`);
      else {
        for (const [key, v] of Object.entries(parsed.projects)) {
          if (!isObj(v)) continue;
          entries.push({ name: str(v.name) || key, folder: str(v.path) || key, id: str(v.id) });
        }
      }
    } catch (e) { faults.push(`${registryFile}: ${reason(e)}`); }
  }
  return { entries, faults };
}

export async function readBoard(opts: BoardOptions = {}): Promise<BoardData> {
  const now = opts.now ?? new Date();
  const { entries, faults } = readRegistryEntries(opts.home);
  const missing: BoardMissing[] = [];
  const states: ProjectState[] = [];
  for (const e of entries) {
    const r = readProject(e.name, e.folder, e.id);
    if ('state' in r) states.push(r.state);
    else if ('missing' in r) missing.push(r.missing);
    else faults.push(r.fault);
  }
  const git = await gitStep(states, opts);
  const budgetMs = gitBudgetMs(opts) ?? BOARD_GIT_MS;
  for (const s of states) {
    if (!git.get(s.project.folder)!.timedOut) continue;
    s.project.git_timed_out = true;
    faults.push(`${s.project.name}: git timed out after ${budgetMs / 1000} s; merge state and "Merge in" rows unknown`);
  }
  for (const s of states) if (git.get(s.project.folder)!.freshTimedOut) faults.push(`${s.project.name}: git timed out after ${budgetMs / 1000} s; Change open not checked`);
  const beads: BoardBead[] = [];
  const waiting: WaitingRow[] = [];
  const older: WaitingRow[] = [];
  for (const s of states) faults.push(...s.approvalFaults);
  for (const s of states) buildProject(s, git.get(s.project.folder)!, now, beads, waiting, older);
  for (const s of states) {
    const ms = lastWorkMs(s);
    s.project.last_work = ms === null ? null : new Date(ms).toISOString();
    s.project.active = ms !== null && ms >= now.getTime() - BOARD_ACTIVE_DAYS * 86_400_000;
  }
  const byTime = (a: WaitingRow, b: WaitingRow): number => {
    if ((a.kind === 'approval') !== (b.kind === 'approval')) return a.kind === 'approval' ? -1 : 1;
    const ta = timeMs(a.time); const tb = timeMs(b.time);
    if (ta === null && tb !== null) return -1;
    if (ta !== null && tb === null) return 1;
    if (ta !== null && tb !== null && ta !== tb) return ta - tb;
    return a.project.localeCompare(b.project) || a.title.localeCompare(b.title);
  };
  waiting.sort(byTime);
  older.sort(byTime);
  beads.sort((a, b) => rank(a.priority) - rank(b.priority) || a.project.localeCompare(b.project) || a.ref.localeCompare(b.ref, 'en', { numeric: true }));
  return { generated_at: now.toISOString(), projects: states.map(s => s.project), beads, waiting, older_questions: older, faults, missing };
}
