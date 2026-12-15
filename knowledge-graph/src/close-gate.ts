/**
 * Client side of the close gate (Epic knowle-n53hs7h): a non-step bead closes only with proof its work was
 * done. Before `issue_close` / `issue_update` to closed the client looks for a packet of the bead on this
 * machine and runs the complete lint on it (git work belongs here, never under the daemon's RPC mutex).
 *  - a packet here: the complete lint must pass, else the close is refused with its first violations (a
 *    `no_packet_reason` does not bypass a failing packet); on a pass the internal flag `packet_lint_passed`,
 *    the packet id and the git user.name go to the daemon;
 *  - no packet here: refused unless `no_packet_reason` is given (its packet may live on another machine).
 * The daemon enforces the same rule for a caller that skips the client.
 */
import type { ProjectInfo } from './project.js';
import { listPackets } from './pr/packet-store.js';
import { runLint } from './pr/lint.js';
import { git } from './pr/diff-hash.js';
import { briefsFromSync } from './links/bead-links.js';

export interface CloseGateOptions { userFile?: string; env?: NodeJS.ProcessEnv; sessionId?: string }

const INTERNAL = ['packet_lint_passed', 'packet_id', 'closed_by'] as const;

/** `params` with the close proof added (or the close refused). Other tools and non-closing updates pass through. */
export async function closeParams(
  project: ProjectInfo,
  params: Record<string, unknown>,
  o: CloseGateOptions = {},
  tool: 'issue_close' | 'issue_update' = 'issue_close',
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
  const packets = listPackets(project.kgDir).filter(e => e.packet?.bead?.ref === ref);
  if (packets.length === 0) {
    if (!reason) {
      throw new Error(`Cannot close ${ref}: no packet of it on this machine, so nothing here proves its work was done | fix: close it on the machine that holds its packet, or give no_packet_reason (the developer left, the machine is lost); a bead closed that way never counts as done for kg promises`);
    }
    out.closed_by = who;
    return out;
  }
  for (const e of packets) {
    const run = await runLint({ root: project.projectDir, packetId: e.id, complete: true, sessionId: o.sessionId ?? '', userFile: o.userFile, env: o.env });
    if (run.exitCode !== 0) {
      const lines = (run.lines.length ? run.lines : run.violations.map(v => `${v.rule} ${v.file}: ${v.reason}`)).slice(0, 5);
      throw new Error(`Cannot close ${ref}: packet ${e.id} fails the complete lint (${run.violations.length} violation(s)); first: ${lines.join(' / ')} | fix: kg pr lint --complete, then close again`);
    }
  }
  out.packet_lint_passed = true;
  out.packet_id = packets.map(e => e.id).join(', ');
  out.closed_by = who;
  return out;
}
