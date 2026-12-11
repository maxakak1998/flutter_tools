/**
 * The local completeness gate (spec 9.4): `kg pr gate`. S0 (the branch has a packet), lint
 * --complete in the packet's mode, V1-V3 when the team
 * requires Validation (task B5), and the hook's decision (task B7). No model, no host, no daemon.
 */
import { existsSync, readFileSync, realpathSync } from 'fs';
import { join, relative, resolve, isAbsolute, dirname } from 'path';
import { artifactsDir, readArtifactList } from '../artifacts.js';
import { diffHash, sha256Hex, git, KG_DATA_PATHS, type DiffHash } from './diff-hash.js';
import { formatViolation, runLint, fullTemplateCheck, checkStructure, checkPlaceholders, placeholderSource, type Violation } from './lint.js';
import { openPacket, OpenError, currentBranch, findPacket, findTrackedPacket, isTargetBranch, writePacket, PacketLookupError, type Opened, type PacketJson } from './packet-store.js';
import { getSetting, loadSettings, SettingsError, type LoadedSettings } from './settings.js';
import { discoverProject, type ProjectInfo } from '../project.js';
import { analyzeCommand, type CommitInfo, type HookAction } from './hook-commands.js';
import { appendActivity } from '../activity-log.js';
import { fileDeclaring } from './templates.js';
import { BYPASS_PREFIX } from './evidence.js';
import { readBead } from './bead.js';
import { runLintDir, type HandoverOptions } from './handover.js';
import { flowRequired } from './setup.js';

export interface GateOptions { root: string; packetId?: string; branch?: string; sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv }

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

/** S4 (spec 9.4, 9.5): a hook bypass is an info line, because the full gate has just judged the change. */
export function ruleS4(p: Pick<PacketJson, 'gate_bypass'>): { violations: Violation[]; info: string[] } {
  const violations: Violation[] = [];
  const info: string[] = [];
  for (const b of p.gate_bypass ?? []) {
    const day = b.at.slice(0, 10);
    if (b.kind === 'hook') info.push(`info: S4 packet.json: the hook was bypassed on ${day} ("${b.reason}"); the full gate above judged the change`);
  }
  return { violations, info };
}

/** V3 from a hand-over (spec 9.5 step 5): only the team's shared runners and steps count; a launcher is per machine (D18), so an info line. */
export function overridesInCi(overrides: { key: string; layer: string }[]): { violations: Violation[]; info: string[] } {
  const violations: Violation[] = [];
  const info: string[] = [];
  for (const x of overrides) {
    if (x.key.startsWith('pr.runners.') || x.key.startsWith('pr.steps.')) {
      violations.push({ rule: 'V3', file: 'verdict.json', reason: `made with ${x.key} from the ${x.layer} settings; in CI only the team's shared runners and steps count`, fix: `remove ${x.key} from the ${x.layer} settings, then kg pr validate` });
    } else if (x.key.startsWith('agents.launchers.')) info.push(`info: V3 verdict.json: launcher ${x.key} from the ${x.layer} settings (a launcher is per machine, never shared)`);
  }
  return { violations, info };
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

/** V1-V3 (spec 9.4), only when gate.require_validation is on (a local file may turn it on, never off). */
export function rulesV(o: Opened, diff: DiffHash | null, beadSha: string | null): Violation[] {
  if (getSetting(o.settings, 'pr.gate.require_validation') !== true) return [];
  const vName = `${o.set.set.validation_file}.md`;
  const verdictPath = o.handover?.verdictPath ?? join(o.dir, 'verdict.json');
  if (!existsSync(join(o.dir, vName)) || !existsSync(verdictPath)) return [{ rule: 'V1', file: 'packet', reason: 'no local validation', fix: 'kg pr validate' }];
  let verdict: { diff_hash?: string; packet_hash?: string; mode?: string; status?: string };
  try { verdict = JSON.parse(readFileSync(verdictPath, 'utf-8')); }
  catch (e) { return [{ rule: 'V1', file: 'verdict.json', reason: `does not parse: ${(e as Error).message}`, fix: 'kg pr validate' }]; }
  const ph = packetHash(o, beadSha);
  const dh = diff?.hash ?? '';
  if (verdict.diff_hash !== dh || verdict.packet_hash !== ph || verdict.mode !== o.packet.mode) {
    const mode = verdict.mode !== o.packet.mode ? ` in mode ${verdict.mode}` : '';
    return [{ rule: 'V2', file: 'verdict.json', reason: `made for diff ${short(verdict.diff_hash)} / packet ${short(verdict.packet_hash)}${mode}, the change is now ${short(dh)} / ${short(ph)}`, fix: 'kg pr validate' }];
  }
  const accepted = (getSetting(o.settings, 'pr.gate.accepted_status') as string[] | undefined) ?? ['pass'];
  if (!accepted.includes(String(verdict.status))) return [{ rule: 'V3', file: 'verdict.json', reason: `status is ${verdict.status}, accepted: ${accepted.join(', ')}`, fix: `answer the findings in ${vName}, then kg pr validate` }];
  return [];
}

export async function runGate(go: GateOptions): Promise<GateRun> {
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
  try { diff = diffHash(o.project.projectDir, String(getSetting(o.settings, 'pr.remote')), o.packet.target); } catch { /* lint reported X0 */ }
  const v: Violation[] = [...lint.violations];
  const beadSha = (await readBead(o.project, o.packet.bead.ref, go.sessionId)).bead?.contentSha256 ?? null;
  v.push(...rulesV(o, diff, beadSha));
  return { exitCode: v.length ? 1 : 0, violations: v, lines: v.map(x => gateLine(x, o)), info: lint.info, opened: o, diff };
}

/** S5: the folder is what the export handed over as ready: not a draft, same diff, same files (a slot edited after the export changes the packet hash). */
export function ruleS5(o: Opened, diff: DiffHash | null, beadSha: string | null): Violation[] {
  const h = o.packet.handed_over;
  const fix = 'kg pr export --url <address> on the author\'s machine, then commit the folder again';
  if (!h || h.draft || !h.ready?.at) return [{ rule: 'S5', file: 'packet.json', reason: 'the hand-over is a draft or was never exported as ready', fix }];
  const out: Violation[] = [];
  if (diff && h.ready.diff_hash !== diff.hash) out.push({ rule: 'S5', file: 'packet.json', reason: `handed over as ready for diff ${short(h.ready.diff_hash)}, the change is now ${short(diff.hash)}`, fix });
  const now = packetHash(o, beadSha);
  if (h.ready.packet_hash !== now) out.push({ rule: 'S5', file: 'packet.json', reason: `a file of the folder was edited after the export (packet ${short(h.ready.packet_hash)}, now ${short(now)})`, fix });
  return out;
}

/** What a CI run cannot judge from a hand-over (spec 9.5). */
export const HANDOVER_SKIPPED = "info: not judged from a hand-over (spec 9.5): the dirty state (read from the run records), S2 and S3 (they need the author's push), whether a person made a manual check";

/**
 * `kg pr gate --packet-dir` (spec 9.5): lint --complete on the folder against base..head of this
 * checkout, S4, V1-V3 (V3 also reads the verdict's overrides). No daemon, no state/, no host.
 */
export async function runGateDir(go: HandoverOptions): Promise<GateRun> {
  const lint = await runLintDir({ ...go, complete: true });
  const o = lint.opened;
  if (!o || lint.exitCode === 2 || lint.exitCode === 4) return { exitCode: lint.exitCode, violations: lint.violations, lines: lint.lines, info: lint.info, opened: o, diff: lint.diff };
  const s4 = ruleS4(o.packet);
  const v: Violation[] = [...lint.violations, ...s4.violations];
  const info = [...lint.info, ...s4.info];
  const rv = rulesV(o, lint.diff, o.model?.bead?.contentSha256 ?? null);
  v.push(...rv);
  if (rv.length === 0 && getSetting(o.settings, 'pr.gate.require_validation') === true && o.handover) {
    try {
      const verdict = JSON.parse(readFileSync(o.handover.verdictPath, 'utf-8')) as { overrides?: { key: string; layer: string }[] };
      const ov = overridesInCi(verdict.overrides ?? []);
      v.push(...ov.violations);
      info.push(...ov.info);
    } catch { /* V1 reported a missing or broken verdict */ }
  }
  v.push(...ruleS5(o, lint.diff, o.model?.bead?.contentSha256 ?? null));
  info.push(HANDOVER_SKIPPED);
  return { exitCode: v.length ? 1 : 0, violations: v, lines: v.map(x => gateLine(x, o)), info, opened: o, diff: lint.diff };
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
      return await Promise.race([openPacket({ root, branch: c.current as string, sessionId: c.input.sessionId, userFile: c.deps.userFile, env: c.deps.env, parse: true, restore: true, check: fullTemplateCheck }), slow]);
    } finally { if (timer) clearTimeout(timer); }
  };
  let o: Opened;
  try {
    try { o = await tryOpen(c.root); }
    catch (e) {
      const main = e instanceof OpenError && e.lookup === 'none' ? mainWorktreeRoot(c.root) : null; // M2
      if (!main) throw e;
      try { o = await tryOpen(main); }
      catch (e2) { if (e2 instanceof OpenError && e2.lookup === 'none') return open(`${c.current} has no packet in this linked worktree or in the main one`); throw e2; }
    }
  } catch (e) {
    if (!(e instanceof OpenError)) return open((e as Error).message.split('\n')[0]);
    if (e.lookup === 'none') {
      if (findTrackedPacket(c.root, c.settings, c.current)) return open(`the tracked packet of ${c.current} could not be restored`);
      if (git(c.root, ['rev-parse', '--git-dir']).stdout.trim() !== git(c.root, ['rev-parse', '--git-common-dir']).stdout.trim()) return open(`${c.current} has no packet in this linked worktree`);
      return block(noPacket);
    }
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
  }
  return out;
}

/**
 * D5: the one-line nudge `kg goal pre-edit` adds before a code edit when the flow is required and the branch has no packet
 * (working folder or tracked mirror, in a linked worktree also the main worktree's) or is a target branch. null = say nothing.
 * Fails open on anything: no git, a KG-owned file, a file outside the project, unreadable settings. At most three short git
 * calls (branch, the tracked-packet listing, worktree paths), each cut off after NUDGE_GIT_MS, no daemon.
 */
const NUDGE_GIT_MS = 500;
export function noPacketNudge(project: ProjectInfo, filePath: string, deps: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): string | null {
  try {
    if (!flowRequired(project.projectDir)) return null;
    const abs = filePath ? resolve(project.projectDir, filePath) : '';
    const rel = abs ? relative(project.projectDir, abs) : null;
    if (rel !== null && (rel.startsWith('..') || isAbsolute(rel))) return null; // outside the project
    if (kgOwnedPath(rel)) return null;
    const branch = currentBranch(project.projectDir, NUDGE_GIT_MS);
    if (!branch) return null;
    const settings = loadSettings({ projectRoot: project.projectDir, userFile: deps.userFile, env: deps.env });
    const find = (kgDir: string, root: string): PacketJson | null => {
      try { return findPacket(kgDir, root, { branch }).packet; }
      catch (e) { if (!(e instanceof PacketLookupError && e.kind === 'none')) throw e; }
      return findTrackedPacket(root, settings, branch, NUDGE_GIT_MS);
    };
    let packet = find(project.kgDir, project.projectDir);
    if (!packet) { // a linked worktree: the gate also looks in the main worktree (state/pr is gitignored)
      const main = mainWorktreeRoot(project.projectDir, NUDGE_GIT_MS);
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
  const root = project.projectDir;
  let settings;
  try { settings = loadSettings({ projectRoot: root, userFile: deps.userFile, env: deps.env }); }
  catch (e) { if (e instanceof SettingsError) return { code: 0, lines: [`${NOT_GATED}${e.message}`] }; throw e; }
  // U5a [H1]: without a pr section the block applies only where the work-loop kg init ran (kg-work recorded); else silent as before.
  let required = false;
  try { required = flowRequired(root); } catch { /* fail open */ }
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
        let found: { dir: string; packet: PacketJson };
        try { found = findPacket(project.kgDir, root, { branch: t.branch }); }
        catch (e) { // a packet that exists only as a tracked mirror is restored first, so the bypass is recorded in it
          if (!(e instanceof PacketLookupError && e.kind === 'none')) throw e;
          const o = await openPacket({ root, branch: t.branch, restore: true, userFile: deps.userFile, env: deps.env, check: fullTemplateCheck });
          found = { dir: o.dir, packet: o.packet };
        }
        const { dir, packet } = found;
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
