/**
 * Client side of the close gate (Epic knowle-n53hs7h): a non-step bead closes only with proof its work was
 * done. Before `issue_close` / `issue_update` to closed the client looks for a packet of the bead on this
 * machine and runs the complete lint on it (git work belongs here, never under the daemon's RPC mutex).
 *  - a packet here: the complete lint must pass, in the folder where the packet's branch is checked out (BR-6), else the close is refused with its first violations (a
 *    `no_packet_reason` does not bypass a failing packet); on a pass the internal flag `packet_lint_passed`,
 *    the packet id and the git user.name go to the daemon;
 *  - no packet here: refused unless `no_packet_reason` is given (its packet may live on another machine) or `merged_change`
 *    is the address of a change merged in ANOTHER repository (an address of this repository's own remote is refused: that work needs a packet);
 *  - both fields together are refused first, whatever else holds.
 * The daemon enforces the same rule for a caller that skips the client.
 */
import type { ProjectInfo } from './project.js';
import { listPackets } from './pr/packet-store.js';
import { runLint } from './pr/lint.js';
import { git, commitMergedInto, packetHead } from './pr/diff-hash.js';
import { briefsFromSync } from './links/bead-links.js';
import { badMergedChange, parseMergedChange } from './merged-change.js';
import { loadSettings, getSetting, projectSettingsRoots } from './pr/settings.js';
import { remoteUrlOf } from './pr/pr-body.js';
import { repoPath } from './pr/gate-target.js';
import { realpathSync } from 'fs';
import { join, relative } from 'path';
import { consentFor, consentRefusal } from './pr/consent.js';
import { readPersonPrompts } from './pr/person-prompt.js';
import { resolveRoot } from './session-store.js';
import { beadDoneState, readJsonDir, brokenItemFiles, brokenFilesNote } from './promises.js';
import { coverageCloseProof } from './pr/coverage.js';
import { defaultOwnPackageDir, ownCommit, qualify } from './build-stamp.js';
import { blockIds, noAnswerText, recordLift, runChild, short7, splitLines } from './newer-build.js';
import type { PacketEntry } from './pr/packet-store.js';

/**
 * BR-6: the folder (the project's folder inside a checkout) whose checked-out branch is `branch`: a linked worktree from
 * `git worktree list --porcelain`, the main checkout, else the current checkout when it is on that branch. null = none
 * has it checked out; the caller refuses and never falls back to another branch.
 */
export function folderOfBranch(projectDir: string, branch: string): string | null {
  const top = git(projectDir, ['rev-parse', '--show-toplevel']);
  if (top.status !== 0) return null;
  let rel: string;
  try { rel = relative(realpathSync(top.stdout.trim()), realpathSync(projectDir)); } catch { return null; }
  const list = git(projectDir, ['worktree', 'list', '--porcelain']);
  if (list.status === 0) {
    for (const block of list.stdout.split(/\n\n+/)) {
      const lines = block.split('\n');
      const path = lines.find(l => l.startsWith('worktree '))?.slice('worktree '.length);
      if (path && lines.includes(`branch refs/heads/${branch}`)) return join(path, rel);
    }
  }
  return git(projectDir, ['branch', '--show-current']).stdout.trim() === branch ? projectDir : null;
}

/** The packet's handed-over head (else its branch tip) is an ancestor of the local target or of a remote-tracking copy of it. */
function mergedHere(projectDir: string, packet: Parameters<typeof packetHead>[1] | null | undefined, target: string): boolean {
  if (!target || !packet) return false;
  const refs = git(projectDir, ['for-each-ref', '--format=%(refname)', `refs/heads/${target}`, `refs/remotes/*/${target}`]).stdout.split('\n').filter(Boolean);
  return commitMergedInto(projectDir, packetHead(projectDir, packet), refs);
}

/** `ownPackageDir` and `handoffTimeoutMs` are parameters for tests, never environment: nothing a command can set picks the judge. */
export interface CloseGateOptions { userFile?: string; env?: NodeJS.ProcessEnv; sessionId?: string; ownPackageDir?: string; handoffTimeoutMs?: number }

/**
 * Epic knowle-btlkh93: the installed lint refused the close. When the build in the packet branch's folder qualifies
 * (src/build-stamp.ts) its `change lint --complete` judges again: exit 0 lifts the refusal (recorded as a `newer-build`
 * bypass plus an activity line); anything else leaves the refusal with one more text. `extra` = '' for no candidate.
 */
function closeHandOff(project: ProjectInfo, e: PacketEntry, folder: string, ref: string, tool: string, violations: string[], o: CloseGateOptions): { lifted: boolean; extra: string } {
  const own = ownCommit(o.ownPackageDir ?? defaultOwnPackageDir());
  const q = qualify(folder, own);
  if (!q.ok) return { lifted: false, extra: q.why === null ? '' : `newer build not used: ${q.why}` };
  const run = runChild(q.cli, ['change', 'lint', '--complete', '--packet', e.id], { cwd: folder, env: { ...(o.env ?? {}), CLAUDE_CODE_SESSION_ID: o.sessionId ?? '' }, input: '', timeoutMs: o.handoffTimeoutMs });
  if (run.kind === 'gone') return { lifted: false, extra: noAnswerText(q.commit, run.why) };
  if (run.code === 1) {
    const said = splitLines(run.stdout.trim() ? run.stdout : run.stderr).slice(0, 5);
    return { lifted: false, extra: `newer build ${short7(q.commit)} also refuses: ${said.join(' / ')}` };
  }
  if (run.code !== 0) return { lifted: false, extra: noAnswerText(q.commit, `exit ${run.code}`) };
  let remote = 'origin';
  try { remote = String(getSetting(loadSettings({ ...projectSettingsRoots(project), userFile: o.userFile, env: o.env }), 'pr.remote')); } catch { /* the default remote */ }
  recordLift({ kgDir: project.kgDir, packetDirs: [e.dir], remote, command: `${tool} ${ref}`, session: o.sessionId ?? '', installed: (own as { commit: string }).commit, newer: q.commit, ids: blockIds(violations), workDir: folder });
  return { lifted: true, extra: '' };
}

const INTERNAL = ['packet_lint_passed', 'packet_id', 'closed_by', 'person_asked_at', 'umbrella_children', 'coverage_review'] as const;

/** The close consent of the person (BR-3, BR-9): the time of the deciding record, or the refusal line. A drop consent also covers a close. */
function consentOrThrow(project: ProjectInfo, ref: string, o: CloseGateOptions): string {
  const sid = (o.sessionId ?? '').trim();
  if (!sid) {
    throw new Error(`Cannot close ${ref} without proof: no session id, so no words of the person can be read | fix: run it inside the Claude Code session where the person asked`);
  }
  let root = sid;
  try { root = resolveRoot(sid); } catch { /* fail open: the id itself */ }
  const names = briefsFromSync(project.kgDir).map(b => b.ref);
  const c = consentFor(readPersonPrompts(root, o.env ?? process.env), ref, names, new Date());
  if (!c.kind) {
    throw new Error(consentRefusal('close', ref, c));
  }
  return c.at;
}

/** BR-7: the non-step refs of the bead's `blocked_by` (the call's own list when it sets one). */
function umbrellaChildren(project: ProjectInfo, ref: string, params: Record<string, unknown>): string[] {
  let list: unknown = params.blocked_by;
  if (!Array.isArray(list)) list = readJsonDir(join(project.kgDir, 'sync', 'chunks')).find(f => f.issue_ref === ref)?.blocked_by;
  return Array.isArray(list) ? [...new Set(list.map(String).filter(r => r && !r.includes('/')))] : [];
}

/**
 * `params` with the close proof added (or the close refused). Other tools and non-closing updates pass through. A refusal
 * adds a note when the sync folder holds item files that do not parse: what the check missed may be in them.
 */
export async function closeParams(
  project: ProjectInfo,
  params: Record<string, unknown>,
  o: CloseGateOptions = {},
  tool: 'issue_close' | 'issue_update' = 'issue_close',
): Promise<Record<string, unknown>> {
  try {
    return await closeParamsChecked(project, params, o, tool);
  } catch (e) {
    const note = e instanceof Error ? brokenFilesNote(brokenItemFiles(project.kgDir)) : '';
    if (!note) throw e;
    throw new Error(`${(e as Error).message}\n${note}`);
  }
}

async function closeParamsChecked(
  project: ProjectInfo,
  params: Record<string, unknown>,
  o: CloseGateOptions,
  tool: 'issue_close' | 'issue_update',
): Promise<Record<string, unknown>> {
  const ref = String(params.issue_ref ?? '');
  const out: Record<string, unknown> = { ...params };
  for (const k of INTERNAL) delete out[k]; // internal fields are the client's to set
  if (tool === 'issue_update' && params.status !== 'closed') return out;
  if (!ref || ref.includes('/')) return out; // a step bead: the daemon refuses it
  const known = briefsFromSync(project.kgDir).find(b => b.ref === ref);
  if (known?.status === 'closed') return out; // closing again is a no-op in the daemon

  const who = git(project.projectDir, ['config', 'user.name']).stdout.trim() || 'unknown';
  const reason = typeof params.no_packet_reason === 'string' ? params.no_packet_reason.trim() : '';
  const mergedRaw = typeof params.merged_change === 'string' ? params.merged_change.trim() : '';
  delete out.merged_change; // re-added below, parsed, only where it decides
  if (mergedRaw && reason) {
    throw new Error(`Cannot close ${ref}: both merged_change and no_packet_reason are given | fix: give one: merged_change (the address of the merged change in another repository) or no_packet_reason`);
  }
  const packets = listPackets(project.kgDir).filter(e => e.packet?.bead?.ref === ref);
  if (packets.length === 0) {
    if (mergedRaw) {
      const merged = parseMergedChange(mergedRaw);
      if (!merged) throw new Error(`Cannot close ${ref}: ${badMergedChange(mergedRaw)}`);
      let remote = '';
      try {
        const settings = loadSettings({ ...projectSettingsRoots(project), userFile: o.userFile, env: o.env });
        remote = remoteUrlOf(project.projectDir, String(getSetting(settings, 'pr.remote') ?? 'origin'));
      } catch { /* settings that do not load: no remote to compare with */ }
      if (remote && repoPath(merged.repoUrl) === repoPath(remote.replace(/\/+$/, ''))) {
        throw new Error(`Cannot close ${ref}: ${merged.address} is a change of this repository's own remote, and work done here needs a packet | fix: kg change new, then close it once its complete check (kg change lint --complete) passes; merged_change is for work merged in another repository`);
      }
      out.merged_change = merged.address;
      out.closed_by = who;
      return out;
    }
    if (!reason) {
      const children = umbrellaChildren(project, ref, params);
      if (children.length === 0) {
        throw new Error(`Cannot close ${ref}: no packet of it on this machine, so nothing here proves its work was done | fix: close it on the machine that holds its packet, or give merged_change (the address of the change merged in another repository), or no_packet_reason (the developer left, the machine is lost), or list the beads that did its work in blocked_by (umbrella close); a bead closed with a reason never counts as done for kg promises`);
      }
      for (const c of children) {
        const st = beadDoneState(project.kgDir, c);
        if (!st.done) throw new Error(`Cannot close ${ref} as an umbrella: ${c} is not done (${st.text}) | fix: finish and close ${c} with proof, or close ${ref} with no_packet_reason (it then never counts as done)`);
      }
      // a current passing coverage review stands in for the consent (Epic knowle-quswalr); a call that sets blocked_by never uses it
      const proof = Array.isArray(params.blocked_by) ? { why: 'the close call sets blocked_by' } : coverageCloseProof(project.kgDir, ref, children);
      if (proof.id12) {
        out.coverage_review = proof.id12;
      } else {
        try { out.person_asked_at = consentOrThrow(project, ref, o); }
        catch (e) { throw new Error(`${(e as Error).message}\ncoverage path not used: ${proof.why}${proof.why?.includes(' | fix: ') ? '' : ` | fix: kg change coverage review --umbrella ${ref} --file <table> --commit <sha> --ci <capture>`}`); } // a reason that carries its own fix keeps it alone
      }
      out.umbrella_children = children;
      out.closed_by = who;
      return out;
    }
    out.person_asked_at = consentOrThrow(project, ref, o);
    out.closed_by = who;
    return out;
  }
  for (const e of packets) {
    const branch = e.packet?.branch ?? '';
    // BR-1: a branch merged into its target has no work folder to find any more; the complete lint then judges the packet
    // against the hash handed over (src/pr/diff-hash.ts packetDiffHash, used by every command that measures the change), from the current checkout.
    const folder = branch ? folderOfBranch(project.projectDir, branch) ?? (mergedHere(project.projectDir, e.packet, e.packet?.target ?? '') ? project.projectDir : null) : project.projectDir;
    if (!folder) {
      throw new Error(`Cannot close ${ref}: packet ${e.id} belongs to branch ${branch}, which is checked out in no folder of this repository, so its change cannot be judged | fix: git worktree add <folder> ${branch} (or check it out here), then close again`);
    }
    const run = await runLint({ root: folder, packetId: e.id, complete: true, sessionId: o.sessionId ?? '', userFile: o.userFile, env: o.env });
    if (run.exitCode !== 0) {
      const lines = (run.lines.length ? run.lines : run.violations.map(v => `${v.rule} ${v.file}: ${v.reason}`)).slice(0, 5);
      const refusal = `Cannot close ${ref}: packet ${e.id} fails the complete lint (${run.violations.length} violation(s)); first: ${lines.join(' / ')} | fix: kg change lint --complete, then close again`;
      const lifted = closeHandOff(project, e, folder, ref, tool, run.violations.map(v => v.rule), o);
      if (lifted.lifted) continue;
      throw new Error(lifted.extra ? `${refusal}\n${lifted.extra}` : refusal);
    }
  }
  out.packet_lint_passed = true;
  out.packet_id = packets.map(e => e.id).join(', ');
  out.closed_by = who;
  return out;
}
