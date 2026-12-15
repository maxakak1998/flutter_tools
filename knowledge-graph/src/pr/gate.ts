/**
 * The local completeness gate (spec 9.4): `kg pr gate`. S0 (the branch has a packet), lint
 * --complete in the packet's mode, V1-V3 when the team
 * requires Validation (task B5), and the hook's decision (task B7). No model, no host, no daemon.
 */
import { existsSync, readFileSync, realpathSync } from 'fs';
import { withGitCache } from '../git-cache.js';
import { join, relative, resolve, isAbsolute, dirname } from 'path';
import { artifactsDir, readArtifactList } from '../artifacts.js';
import { diffHash, sha256Hex, git, KG_DATA_PATHS, type DiffHash } from './diff-hash.js';
import { formatViolation, runLint, fullTemplateCheck, checkStructure, checkPlaceholders, placeholderSource, type Violation } from './lint.js';
import { openPacket, OpenError, currentBranch, findPacket, isTargetBranch, writePacket, PacketLookupError, type Opened, type PacketJson } from './packet-store.js';
import { getSetting, loadSettings, SettingsError, type LoadedSettings } from './settings.js';
import { discoverProject, type ProjectInfo } from '../project.js';
import { analyzeCommand, type CommitInfo, type HookAction } from './hook-commands.js';
import { appendActivity } from '../activity-log.js';
import { fileDeclaring } from './templates.js';
import { BYPASS_PREFIX } from './evidence.js';
import { readBead } from './bead.js';
import { flowRequired } from './setup.js';
import { currentRecord, missingRecordLine, REVIEW_FIX } from './agent-review.js';
import { epicText } from './render.js';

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

/** Spec 7.6: one line per name of the mode; the change and commit lines and the bypass lines are left out. */
export function packetHash(o: Pick<Opened, 'set' | 'modeFiles' | 'dir' | 'packet'>, beadSha: string | null): string {
  const drop: string[] = [];
  for (const r of Object.values(o.set.roles)) for (const s of r.sections ?? []) for (const p of s.parts ?? []) {
    if ((p.role === 'change_ref' || p.role === 'commit_ref') && p.line_prefix) drop.push(p.line_prefix);
  }
  const lines: string[] = [];
  for (const name of o.modeFiles) {
    if (name === o.set.set.bead) { lines.push(`${name} ${beadSha ?? 'missing'}`); continue; }
    const path = join(o.dir, `${name}.md`);
    if (!existsSync(path)) { lines.push(`${name} missing`); continue; }
    const kept = readFileSync(path, 'utf-8').replace(/\r\n/g, '\n').split('\n')
      .filter(l => !drop.some(d => l.startsWith(d)) && !l.startsWith(BYPASS_PREFIX));
    while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
    lines.push(`${name} ${sha256Hex(kept.join('\n'))}`);
  }
  return `sha256:${sha256Hex(lines.join('\n'))}`;
}

/** The gate's form of a violation: `slot N` for P1 and the bead rules; the evidence slot's own P1 fix. */
export function gateLine(v: Violation, o: Opened): string {
  const ev = fileDeclaring(o.set, 'evidence_table');
  let x = v;
  if (v.rule === 'P1' && ev && v.file === `${ev}.md`) x = { ...v, fix: 'kg pr evidence run --row <EV id> -- <test command>, then kg pr evidence sync' };
  let n = 0;
  if (v.rule === 'P1') n = o.modeFiles.findIndex(f => `${f}.md` === v.file) + 1;
  else if (/^B[1-4]$/.test(v.rule)) n = o.modeFiles.indexOf(o.set.set.bead) + 1;
  const line = formatViolation(x);
  return n > 0 ? line.replace(`${v.rule} `, `${v.rule} slot ${n} `) : line;
}

const short = (h: string | undefined): string => (h ?? '').replace(/^sha256:/, '').slice(0, 12) || 'none';

/** The model family of a model name: `claude-sonnet-4-5` and `sonnet` are both `sonnet`; any other name is its own family. */
export function modelFamily(name: string | undefined): string {
  const n = (name ?? '').trim().toLowerCase();
  return /(opus|sonnet|haiku|fable)/.exec(n)?.[1] ?? n;
}

/** V1-V3 (spec 9.4), when gate.require_validation is on (a local file may turn it on, never off) or the packet is in autonomy mode, which adds V4. */
export function rulesV(o: Opened, diff: DiffHash | null, beadSha: string | null): Violation[] {
  const agent = o.packet.review_mode === 'agent';
  if (getSetting(o.settings, 'pr.gate.require_validation') !== true && !agent) return [];
  const vName = `${o.set.set.validation_file}.md`;
  const verdictPath = join(o.dir, 'verdict.json');
  if (!existsSync(join(o.dir, vName)) || !existsSync(verdictPath)) return [{ rule: 'V1', file: 'packet', reason: 'no local validation', fix: 'kg pr validate' }];
  let verdict: { diff_hash?: string; packet_hash?: string; mode?: string; status?: string; model?: string };
  try { verdict = JSON.parse(readFileSync(verdictPath, 'utf-8')); }
  catch (e) { return [{ rule: 'V1', file: 'verdict.json', reason: `does not parse: ${(e as Error).message}`, fix: 'kg pr validate' }]; }
  const ph = packetHash(o, beadSha);
  const dh = diff?.hash ?? '';
  if (verdict.diff_hash !== dh || verdict.packet_hash !== ph || verdict.mode !== o.packet.mode) {
    const mode = verdict.mode !== o.packet.mode ? ` in mode ${verdict.mode}` : '';
    return [{ rule: 'V2', file: 'verdict.json', reason: `made for diff ${short(verdict.diff_hash)} / packet ${short(verdict.packet_hash)}${mode}, the change is now ${short(dh)} / ${short(ph)}`, fix: 'kg pr validate' }];
  }
  const out: Violation[] = [];
  const accepted = (getSetting(o.settings, 'pr.gate.accepted_status') as string[] | undefined) ?? ['pass'];
  if (!accepted.includes(String(verdict.status))) out.push({ rule: 'V3', file: 'verdict.json', reason: `status is ${verdict.status}, accepted: ${accepted.join(', ')}`, fix: `answer the findings in ${vName}, then kg pr validate` });
  // V4 (Epic knowle-mpwa6d9, BR-6): in autonomy mode the validator runs on another model family than the author
  if (agent) {
    const vm = modelFamily(verdict.model);
    const am = modelFamily(o.packet.author_model);
    if (!verdict.model || verdict.model === 'unknown') out.push({ rule: 'V4', file: 'verdict.json', reason: `the validator's model is unknown, so it cannot be shown to differ from the author's (${am || 'unknown'})`, fix: 'kg settings set pr.runners.claude.model <model> (a runner that names its model), then kg pr validate' });
    else if (!am || vm === am) out.push({ rule: 'V4', file: 'verdict.json', reason: `the validator ran on ${verdict.model}, the same model family as the author (${o.packet.author_model ?? 'unknown'})`, fix: 'kg pr validate --runner <a runner on another model family>' });
  }
  return out;
}

/** V5 (Epic knowle-mpwa6d9, BR-6): in autonomy mode the agent review stands in for the person's, so the Epic and the output contract each need a current record that says pass. */
export async function rulesAgentReview(o: Opened, sessionId: string | undefined): Promise<Violation[]> {
  if (o.packet.review_mode !== 'agent') return [];
  const out: Violation[] = [];
  const judge = (label: string, kind: 'epic' | 'output', text: string | null, fix: string): void => {
    if (text === null) return;
    const rec = currentRecord(o.project.kgDir, kind, text);
    if (!rec) out.push({ rule: 'V5', file: 'packet', reason: `no current agent review of the ${label}: never reviewed, or edited since`, fix });
    else if (rec.status !== 'pass') out.push({ rule: 'V5', file: 'packet', reason: `the agent review of the ${label} says ${rec.status}, not pass`, fix: `answer its findings in the text, then ${fix}` });
  };
  const beadName = o.set.set.bead;
  const { bead } = await readBead(o.project, o.packet.bead.ref, sessionId);
  judge('Epic', 'epic', bead ? epicText(o.set.roles[beadName], bead.title, bead.description) : null, REVIEW_FIX.epic(o.packet.bead.ref));
  const outName = fileDeclaring(o.set, 'requirements');
  const outPath = outName ? join(o.dir, `${outName}.md`) : '';
  judge('output contract', 'output', outPath && existsSync(outPath) ? readFileSync(outPath, 'utf-8') : null, REVIEW_FIX.output);
  return out;
}

/** U1, U2 (Epic knowle-0579qjm, BR-4): an urgent packet merges only after the person's one review of this packet and this diff. */
export function rulesU(o: Opened, diff: DiffHash | null, beadSha: string | null): Violation[] {
  if (!o.packet.urgent) return [];
  const fix = 'show the person the hand-over message, then kg pr review --person after their reply';
  const rv = o.packet.review;
  if (!rv) return [{ rule: 'U1', file: 'packet', reason: 'urgent: the one review before merge by the person is not recorded', fix }];
  const ph = packetHash(o, beadSha);
  const dh = diff?.hash ?? '';
  if (rv.packet_hash !== ph || rv.diff_hash !== dh) return [{ rule: 'U2', file: 'packet', reason: `the person reviewed diff ${short(rv.diff_hash)} / packet ${short(rv.packet_hash)}, the change is now ${short(dh)} / ${short(ph)}`, fix: `kg pr export again, then ${fix}` }];
  return [];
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
      const v: Violation = { rule: 'S0', file: 'packet', reason, fix: fix ?? 'kg pr new <slug> --bead <ref>' };
      return { exitCode: 1, violations: [v], lines: [formatViolation(v)], info: [], opened: null, diff: null };
    }
    if (e instanceof OpenError) return { exitCode: e.exitCode, violations: [], lines: e.lines, info: [], opened: null, diff: null };
    throw e;
  }
  const lint = await runLint({ root: go.root, packetId: o.packet.id, complete: true, sessionId: go.sessionId, userFile: go.userFile, env: go.env });
  if (lint.exitCode === 2 || lint.exitCode === 4) return { exitCode: lint.exitCode, violations: lint.violations, lines: lint.lines, info: lint.info, opened: o, diff: null };
  let diff: DiffHash | null = null;
  try { diff = diffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet.target); } catch { /* lint reported X0 */ }
  const v: Violation[] = [...lint.violations];
  const beadSha = (await readBead(o.project, o.packet.bead.ref, go.sessionId)).bead?.contentSha256 ?? null;
  v.push(...rulesV(o, diff, beadSha));
  v.push(...await rulesAgentReview(o, go.sessionId));
  if (!go.skipReview) v.push(...rulesU(o, diff, beadSha));
  return { exitCode: v.length ? 1 : 0, violations: v, lines: v.map(x => gateLine(x, o)), info: lint.info, opened: o, diff };
}

export interface HookInput { command: string; cwd: string; sessionId?: string }
export interface HookResult { code: 0 | 2; lines: string[] }
type Outcome = { kind: 'open'; line: string } | { kind: 'block'; lines: string[] };

const NOT_GATED = 'kg-pr-gate: not gated: ';

/** `owner/name` (or a GitLab group path) of a remote URL or a --repo value, lower-cased. */
export function repoPath(s: string): string {
  let t = s.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  t = t.replace(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?[^/]+\//i, '');
  t = t.replace(/^[^@\s/]+@[^:]+:/, '');
  const parts = t.split('/');
  if (parts.length > 2 && parts[0].includes('.')) parts.shift();
  return parts.join('/').toLowerCase();
}

/** True when `ref` (a number or an address) is the change recorded in `url`. */
function recorded(ref: string, url: string): boolean {
  if (!url) return false;
  if (/^\d+$/.test(ref)) return new RegExp(`/(merge_requests|pull|pulls)/${ref}/?$`).test(url);
  return ref.replace(/\/+$/, '') === url.replace(/\/+$/, '');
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
  project: ProjectInfo; root: string; where: string; settings: LoadedSettings; act: HookAction; current: string | null;
  input: HookInput; deps: { userFile?: string; env?: NodeJS.ProcessEnv }; missing: boolean;
}

const COMMIT_READ_MS = 2000;

/** Absolute path of `git rev-parse <arg>` run in `cwd`, or null. */
function gitPath(cwd: string, arg: string, timeoutMs?: number): string | null {
  const r = git(cwd, ['rev-parse', arg], timeoutMs);
  if (r.status !== 0 || !r.stdout.trim()) return null;
  try { return realpathSync(resolve(cwd, r.stdout.trim())); } catch { return null; }
}

/** For a linked worktree: the matching project folder inside the main worktree, else null. */
function mainWorktreeRoot(root: string, timeoutMs?: number): string | null {
  const gd = gitPath(root, '--git-dir', timeoutMs);
  const common = gitPath(root, '--git-common-dir', timeoutMs);
  const top = gitPath(root, '--show-toplevel', timeoutMs);
  if (!gd || !common || !top || gd === common) return null;
  const mainTop = dirname(common);
  const rel = relative(top, realpathSync(root));
  const cand = join(mainTop, rel);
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
  try { range = diffHash(root, remote, target, { head: branch }).range; } catch { return false; }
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
  // M1: a nested repository (submodule, worktree, a clone inside the project) is not this project's
  const here = gitPath(c.where, '--show-toplevel');
  const mine = gitPath(c.root, '--show-toplevel');
  if (!here || !mine) return open('git could not find the repository');
  if (here !== mine) return open(`${c.where} is a different repository`);
  const paths = commitPaths(c.where, info);
  if (paths === null) return open('git could not list the paths of this commit');
  const prefix = git(c.root, ['rev-parse', '--show-prefix']);
  if (prefix.status !== 0) return open('git could not read the project folder');
  const pre = prefix.stdout.trim();
  if (paths.every(p => kgOwnedPath(p.startsWith(pre) ? p.slice(pre.length) : null))) return []; // nothing, or KG data only
  if (c.missing) return [{ kind: 'block', lines: ['PR flow missing: run kg init'] }];
  const block = (...lines: string[]): Outcome[] => [{ kind: 'block', lines }];
  if (!c.current) return block('commit: HEAD is detached, so no packet applies | fix: check out the branch of your packet (for a rebase, KG_PR_GATE_SKIP="<reason>")');
  // D2 (review MED 1): the target branch itself takes no code commit, whatever the packet lookup would say below
  const settingsTarget = String(getSetting(c.settings, 'pr.target_branch'));
  const onTargetLine = `commit: ${c.current} is the target branch | fix: git switch -c <type>/<slug>, then load the kg-work skill (bead, Epic reviewed by the person, kg pr new), or move an existing packet with kg pr rebind --branch <that branch>`;
  if (isTargetBranch(c.current, settingsTarget)) return block(onTargetLine);
  const noPacket = `commit: ${c.current} has no packet | fix: load the kg-work skill (branch, bead, Epic reviewed by the person, kg pr new <slug> --bead <ref>) before committing code`;
  const tryOpen = async (root: string): Promise<Opened> => {
    let timer: NodeJS.Timeout | undefined;
    const slow = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('reading the packet took too long')), COMMIT_READ_MS); });
    try {
      return await Promise.race([openPacket({ root, branch: c.current as string, sessionId: c.input.sessionId, userFile: c.deps.userFile, env: c.deps.env, parse: true, check: fullTemplateCheck }), slow]);
    } finally { if (timer) clearTimeout(timer); }
  };
  let o: Opened;
  try { o = await tryOpen(c.root); } // a linked worktree shares the main checkout's KG, so this lookup is complete (knowle-rh8cloq)
  catch (e) {
    if (!(e instanceof OpenError)) return open((e as Error).message.split('\n')[0]);
    if (e.lookup === 'none') return block(noPacket);
    if (e.message === 'K2') return block(`commit: fill the Epic, output contract and task file first (K2) | fix: kg pr lint`, ...e.lines);
    if (e.lookup === 'unreadable') return open(e.lines[0] ?? e.message); // M3: one broken folder must not stop every commit
    if (e.lookup) return block(...e.lines); // ambiguous
    return open(e.lines[0] ?? e.message);
  }
  // D2: a packet never lives on its own target branch (an old packet made before that rule is still refused code commits)
  if (isTargetBranch(c.current, settingsTarget, o.packet.target)) return block(onTargetLine);
  const model = o.model;
  if (!model) return open('the packet could not be read');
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
    v.push(...checkStructure(pf, o.set.roles[name]), ...checkPlaceholders(pf, placeholderSource(o.set, name)));
  }
  if (v.length) {
    const ids = [...new Set(v.map(x => x.rule))].sort().join(', ');
    out.push({ kind: 'block', lines: [`commit: fill the Epic, output contract and task file first (${ids}) | fix: kg pr lint`, ...v.slice(0, 5).map(formatViolation)] });
    return out;
  }
  // Epic knowle-mpwa6d9 BR-4: the Epic and the output contract each need a current agent review before a code commit; urgent never blocks (BR-5)
  if (!o.packet.urgent) out.push(...reviewCheck(o));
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
      if (!currentRecord(o.project.kgDir, 'epic', text)) lines.push(`commit: ${missingRecordLine('epic', text, REVIEW_FIX.epic(o.packet.bead.ref))}`);
    }
  }
  const outName = fileDeclaring(o.set, 'requirements');
  const outPath = outName ? join(o.dir, `${outName}.md`) : '';
  if (outPath && existsSync(outPath)) {
    const text = readFileSync(outPath, 'utf-8');
    if (!currentRecord(o.project.kgDir, 'output', text)) lines.push(`commit: ${missingRecordLine('output', text, REVIEW_FIX.output)}`);
  }
  return lines.length ? [{ kind: 'block', lines }] : [];
}

/**
 * D5: the one-line nudge `kg goal pre-edit` adds before a code edit when the flow is required and the branch has no packet
 * (working folder only; in a linked worktree also the main worktree's) or is a target branch. null = say nothing.
 * Fails open on anything: no git, a KG-owned file, a file outside the project, unreadable settings. At most two short git
 * calls (branch, worktree paths), each cut off after NUDGE_GIT_MS, no daemon.
 */
const NUDGE_GIT_MS = 500;
export function noPacketNudge(project: ProjectInfo, filePath: string, deps: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): string | null {
  try {
    if (!flowRequired(project.projectDir)) return null;
    const abs = filePath ? resolve(project.workDir, filePath) : '';
    const rel = abs ? relative(project.workDir, abs) : null;
    if (rel !== null && (rel.startsWith('..') || isAbsolute(rel))) return null; // outside the project
    if (kgOwnedPath(rel)) return null;
    const branch = currentBranch(project.workDir, NUDGE_GIT_MS);
    if (!branch) return null;
    const settings = loadSettings({ projectRoot: project.projectDir, userFile: deps.userFile, env: deps.env });
    const find = (kgDir: string, root: string): PacketJson | null => {
      try { return findPacket(kgDir, root, { branch }).packet; }
      catch (e) { if (!(e instanceof PacketLookupError && e.kind === 'none')) throw e; }
      return null;
    };
    let packet = find(project.kgDir, project.workDir);
    if (!packet) { // a linked worktree: the gate also looks in the main worktree (state/pr is gitignored)
      const main = mainWorktreeRoot(project.workDir, NUDGE_GIT_MS);
      if (main) packet = find(join(main, '.knowledge-graph'), main);
    }
    const onTarget = isTargetBranch(branch, String(getSetting(settings, 'pr.target_branch')), packet?.target);
    if (packet && !onTarget) return null;
    return 'No packet on ' + branch + ': a work request goes through kg-work first (branch, bead, the person reviews the Epic and output contract) before any code edit.';
  } catch { return null; }
}

/**
 * `kg pr gate --hook` (spec 9.4): block the author's own gap, open (with one line) what the hook
 * cannot judge, pass the rest. Silent where the flow is not adopted (spec 4.2).
 */
export async function hookDecision(input: HookInput, deps: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): Promise<HookResult> {
  const a = analyzeCommand(input.command);
  if (a.actions.length === 0) return { code: 0, lines: [] };
  const project = discoverProject(input.cwd);
  if (!project) return { code: 0, lines: [] };
  const root = project.workDir; // git questions; the project files (settings, installed.json) are read from projectDir
  let settings;
  try { settings = loadSettings({ projectRoot: project.projectDir, userFile: deps.userFile, env: deps.env }); }
  catch (e) { if (e instanceof SettingsError) return { code: 0, lines: [`${NOT_GATED}${e.message}`] }; throw e; }
  // U5a [H1]: without a pr section the block applies only where the work-loop kg init ran (kg-work recorded); else silent as before.
  let required = false;
  try { required = flowRequired(project.projectDir); } catch { /* fail open */ }
  const missing = !settings.adopted;
  if (missing && !required) return { code: 0, lines: [] };
  const fatal = settings.findings.filter(f => f.fatal);
  if (fatal.length) return { code: 0, lines: [`${NOT_GATED}settings refused (${fatal.map(f => f.rule).join(', ')})`] };
  if (git(root, ['rev-parse', '--show-toplevel']).status !== 0) return { code: 0, lines: [`${NOT_GATED}not a git repository`] };
  const remote = String(getSetting(settings, 'pr.remote'));
  const current = currentBranch(root);

  if (a.skipReason && !missing) {
    const at = new Date().toISOString();
    for (const act of a.actions) for (const t of targetsOf(act, current)) {
      try {
        const { dir, packet } = findPacket(project.kgDir, root, { branch: t.branch });
        let hash = '';
        try { hash = diffHash(root, remote, packet.target).hash; } catch { /* recorded without a hash */ }
        packet.gate_bypass.push({ at, kind: 'hook', reason: a.skipReason, command: act.text, diff_hash: hash });
        writePacket(dir, packet);
      } catch { /* no packet for that branch: the activity line still records it */ }
    }
    appendActivity(join(project.kgDir, 'activity.log'), { ts: at, session: input.sessionId || 'unknown', event: 'pr_gate_bypass', reason: a.skipReason, command: a.actions.map(x => x.text).join(' ; ') });
    return { code: 0, lines: [`kg-pr-gate: bypassed (${a.skipReason}); recorded in the packet and in .knowledge-graph/activity.log`] };
  }

  const remoteUrl = git(root, ['remote', 'get-url', remote]).stdout.trim();
  const outcomes: Outcome[] = [];
  for (const act of a.actions) {
    const where = act.dir ? resolve(input.cwd, act.dir) : input.cwd;
    const rel = relative(root, where);
    if (rel.startsWith('..') || isAbsolute(rel)) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${act.tool} runs outside this repository` }); continue; }
    if (act.repo && repoPath(act.repo) !== repoPath(remoteUrl)) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${act.repo} is not this repository's ${remote}` }); continue; }

    if (act.kind === 'commit') { // before the missing block: KG-data-only commits pass there too (M4)
      if (required) outcomes.push(...await commitCheck({ project, root, where, settings, act, current, input, deps, missing }));
      continue;
    }
    if (missing) {
      if (act.kind === 'open' && act.draft) continue; // a draft opens ungated, as when adopted
      if (!outcomes.some(o => o.kind === 'block')) outcomes.push({ kind: 'block', lines: ['PR flow missing: run kg init'] });
      continue;
    }
    if (act.kind === 'push') {
      if (act.unjudged) { outcomes.push({ kind: 'open', line: `kg-pr-gate: ${act.unjudged}` }); continue; }
      for (const t of targetsOf(act, current)) {
        let found;
        try { found = findPacket(project.kgDir, root, { branch: t.branch }); }
        catch (e) { if (e instanceof PacketLookupError && e.kind === 'none') continue; outcomes.push({ kind: 'block', lines: [`packet: ${(e as Error).message}`] }); continue; }
        const ready = found.packet.handed_over?.ready;
        if (!ready?.at) continue; // never handed over as ready: pushes are free (S3)
        let now = '';
        try { now = diffHash(root, remote, found.packet.target, { head: t.src }).hash; }
        catch (e) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${(e as Error).message.split('\n')[0]}` }); continue; }
        if (now !== ready.diff_hash) outcomes.push({ kind: 'block', lines: [`S3 push: ${t.branch} was handed over for diff ${short(ready.diff_hash)}, this push makes it ${short(now)} | fix: kg pr evidence run ..., kg pr evidence sync, kg pr export --url <address>, then push and replace the attached files`] });
      }
      continue;
    }
    if (act.draft) continue; // a draft opens ungated
    const branch = act.branch ?? current;
    if (!branch) { outcomes.push({ kind: 'open', line: `${NOT_GATED}HEAD is detached` }); continue; }
    if (act.changeRef) {
      let url = '';
      try { url = findPacket(project.kgDir, root, { branch }).packet.change.url; } catch { /* no packet: nothing recorded */ }
      if (!recorded(act.changeRef, url)) {
        const shown = /^\d+$/.test(act.changeRef) ? `${act.tool.startsWith('glab') ? '!' : '#'}${act.changeRef}` : act.changeRef;
        outcomes.push({ kind: 'open', line: `${NOT_GATED}${shown} is not recorded for ${branch}; record it with kg pr export --draft --url <address>` });
        continue;
      }
    }
    if (act.branch && act.branch !== current) {
      let hasPacket = true;
      try { findPacket(project.kgDir, root, { branch }); } catch { hasPacket = false; }
      if (hasPacket) { outcomes.push({ kind: 'open', line: `info: ${branch} is not checked out here; the gate judges only the current branch` }); continue; }
    }
    let targetBranch = String(getSetting(settings, 'pr.target_branch'));
    try { targetBranch = findPacket(project.kgDir, root, { branch }).packet.target; } catch { /* no packet: the setting names the target */ }
    if (changeIsKgDataOnly(root, remote, targetBranch, branch)) continue; // BR-4: the commit gate lets this change land anywhere; so does the PR gate
    const g = await runGate({ root, branch, sessionId: input.sessionId, userFile: deps.userFile, env: deps.env });
    if (g.exitCode === 4 && !g.lines.some(l => l.startsWith('K2'))) { outcomes.push({ kind: 'open', line: `${NOT_GATED}the team's template set is unusable (K1); run kg pr templates check` }); continue; }
    const lines = g.exitCode === 0 ? [] : [...g.lines];
    // S2: the change must show the content the evidence describes
    const pushedEarlier = act.pushes || a.actions.some(x => x.index < act.index && x.kind !== 'ready' && x.pushes && targetsOf(x, current).some(t => t.branch === branch));
    if (!pushedEarlier) {
      const pushed = git(root, ['rev-parse', '--verify', '-q', `${branch}@{push}`]);
      if (pushed.status !== 0) lines.push(`S2 branch ${branch}: never pushed | fix: push first (git push -u ${remote} ${branch}), then run the command again`);
      else {
        const head = git(root, ['rev-parse', branch]).stdout.trim();
        const shown = pushed.stdout.trim();
        if (head && head !== shown) lines.push(`S2 branch ${branch}: HEAD ${head.slice(0, 7)} is not pushed; the change would show ${shown.slice(0, 7)} | fix: git push, then run the command again`);
      }
    }
    if (lines.length) outcomes.push({ kind: 'block', lines });
  }
  const blocks = outcomes.flatMap(o => (o.kind === 'block' ? o.lines : []));
  if (blocks.length) return { code: 2, lines: blocks };
  return { code: 0, lines: outcomes.flatMap(o => (o.kind === 'open' ? [o.line] : [])) };
}
