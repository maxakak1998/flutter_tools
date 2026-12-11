/**
 * The local completeness gate (spec 9.4): `kg pr gate`. S0 (the branch has a packet), lint
 * --complete in the packet's mode, V1-V3 when the team
 * requires Validation (task B5), and the hook's decision (task B7). No model, no host, no daemon.
 */
import { existsSync, readFileSync } from 'fs';
import { join, relative, resolve, isAbsolute } from 'path';
import { diffHash, sha256Hex, git, KG_DATA_PATHS, type DiffHash } from './diff-hash.js';
import { formatViolation, runLint, fullTemplateCheck, type Violation } from './lint.js';
import { openPacket, OpenError, currentBranch, findPacket, findTrackedPacket, writePacket, PacketLookupError, type Opened, type PacketJson } from './packet-store.js';
import { getSetting, loadSettings, SettingsError } from './settings.js';
import { discoverProject } from '../project.js';
import { analyzeCommand, type HookAction } from './hook-commands.js';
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

/** Commits of `range` (no merges) that touch a path outside the KG data paths: one git call for the whole range. */
function codeCommitCount(root: string, range: string): number | null {
  const prefix = git(root, ['rev-parse', '--show-prefix']);
  if (prefix.status !== 0) return null;
  const pre = prefix.stdout.trim();
  const log = git(root, ['log', '--no-merges', '--name-only', '-z', '--format=%x01%H', range]);
  if (log.status !== 0) return null;
  let n = 0;
  for (const chunk of log.stdout.split('\x01').slice(1)) {
    const paths = chunk.split('\0').slice(1).map(x => x.replace(/^\n+/, '')).filter(Boolean);
    const kgOnly = paths.length > 0 && paths.every(x => KG_DATA_PATHS.some(d => x.startsWith(`${pre}${d}/`)));
    if (!kgOnly) n++;
  }
  return n;
}

/** What a push sends, per branch: refspecs of the command, else its own branch (glab --push) or the current one. Deletions and tags are left out. */
function pushTargets(a: HookAction, current: string | null): { branch: string; src: string }[] {
  if (a.refspecs.length === 0) {
    const b = a.branch ?? current;
    return b ? [{ branch: b, src: b }] : [];
  }
  return a.refspecs.filter(r => !r.del).map(r => {
    const src = r.src === 'HEAD' || r.src === '' ? current ?? '' : r.src;
    const dst = r.dst === 'HEAD' ? current ?? '' : r.dst;
    return { branch: dst, src };
  }).filter(t => t.branch && t.src);
}

/**
 * S6 (U5a, W5.1): a pushed branch with no packet, carrying commits that are not on <remote>/<target> and touch a path
 * outside the KG data paths [H2]. Returns a block line, an open line, or null. Never throws: an error opens.
 */
function s6Check(root: string, remote: string, target: string, t: { branch: string; src: string }, hasTracked: () => boolean): { block?: string; open?: string } | null {
  try {
    if (t.branch.startsWith('refs/tags/') || t.src.startsWith('refs/tags/')) return null;
    const isBranch = git(root, ['rev-parse', '--verify', '-q', `refs/heads/${t.src.replace(/^refs\/heads\//, '')}`]).status === 0;
    const isTag = git(root, ['rev-parse', '--verify', '-q', `refs/tags/${t.src}`]).status === 0;
    if (isTag && !isBranch) return null; // a bare tag name
    const base = `refs/remotes/${remote}/${target}`;
    if (git(root, ['rev-parse', '--verify', '-q', base]).status !== 0) return { open: `${NOT_GATED}S6: ${remote}/${target} is not fetched here` };
    if (git(root, ['rev-parse', '--verify', '-q', `${t.src}^{commit}`]).status !== 0) return { open: `${NOT_GATED}S6: cannot read ${t.src}` };
    const n = codeCommitCount(root, `${base}..${t.src}`);
    if (n === null) return { open: `${NOT_GATED}S6: cannot list the commits of ${t.src}` };
    if (n === 0 || hasTracked()) return null;
    return { block: `S6 push: ${t.branch} has no packet and sends ${n} commit(s) not on ${remote}/${target} | fix: open its packet (kg pr new <slug> --bead <ref>)` };
  } catch (e) { return { open: `${NOT_GATED}S6: ${(e as Error).message.split('\n')[0]}` }; }
}

/** The branches an action is about, with the commit each push sends. */
function targetsOf(a: HookAction, current: string | null): { branch: string; src: string }[] {
  if (a.kind !== 'push') return [{ branch: a.branch ?? current ?? '', src: 'HEAD' }];
  if (a.refspecs.length === 0) return current ? [{ branch: current, src: 'HEAD' }] : [];
  return a.refspecs.map(r => ({ branch: r.dst === 'HEAD' ? current ?? '' : r.dst, src: r.src || 'HEAD' }));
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

    if (missing) {
      if (act.kind === 'open' && act.draft) continue; // a draft opens ungated, as when adopted
      if (!outcomes.some(o => o.kind === 'block')) outcomes.push({ kind: 'block', lines: ['PR flow missing: run kg init'] });
      continue;
    }
    if (act.pushes && required) {
      if (act.unjudged && /--(all|mirror)\b/.test(act.unjudged)) {
        outcomes.push({ kind: 'block', lines: [`S6 push: ${act.unjudged.replace(' is not judged', '')} cannot be judged | fix: push the branch by name (git push ${remote} <branch>)`] });
      } else if (!act.unjudged) {
        for (const t of pushTargets(act, current)) {
          const has = (br: string): boolean => { try { findPacket(project.kgDir, root, { branch: br }); return true; } catch (e) { return !(e instanceof PacketLookupError && e.kind === 'none'); } };
          const srcBranch = t.src.replace(/^refs\/heads\//, '');
          if (has(t.branch) || has(srcBranch)) continue; // a packet (or a lookup problem the S3 path reports)
          const r = s6Check(root, remote, String(getSetting(settings, 'pr.target_branch')), t, () => findTrackedPacket(root, settings, t.branch) !== null || findTrackedPacket(root, settings, srcBranch) !== null);
          if (r?.block) outcomes.push({ kind: 'block', lines: [r.block] });
          else if (r?.open) outcomes.push({ kind: 'open', line: r.open });
        }
      }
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
