/**
 * `kg change evidence rerun` (Epic knowle-sihi315, BR-9, BR-10): after an install, a rebase or a new commit, re-run each
 * out-of-date recorded test command once, and list what only a person can redo (a manual check, an attached file).
 * A red-first run (a failing run a problem line of the task file names, kept on purpose) is left alone.
 */
import { captureRun, loadLedger, latestProofs, proofState, splitCommand, syncEvidence, fileLabel, CommandRefusedError, DirtyTreeError, type RunRecord } from './evidence.js';
import { diffHash, isDirty } from './diff-hash.js';
import { getSetting } from './settings.js';
import type { Opened } from './packet-store.js';

/** One POSIX single-quoted word: no character but `'` is special inside it, and `'` is written `'\\''`. */
function shellQuote(s: string): string { return `'${s.replace(/'/g, `'\\''`)}'`; }

export interface RerunResult { lines: string[]; exit: 0 | 1 }

export async function rerunEvidence(o: Opened): Promise<RerunResult> {
  const model = o.model;
  const root = o.project.workDir;
  const remote = String(getSetting(o.settings, 'pr.remote'));
  if (!model) return { lines: ['the packet has no readable evidence items | fix: kg change lint'], exit: 1 };
  if (isDirty(root)) return { lines: [`the working tree has changes outside the KG data folders; commit them first, nothing was re-run`], exit: 1 };

  const hash = diffHash(root, remote, o.packet.target).hash;
  const records = loadLedger(o.dir).records;
  const named = (model.byRole.problems ?? []).map(p => p.text).join('\n');
  const redFirst = (r: RunRecord): boolean => r.kind === 'run' && r.exit_code !== 0 && named.includes(r.id);
  // out of date = the shared judge says stale or dirty; a proof of the old code is never re-run or listed: no run of today can show it again
  const outOfDate = (r: RunRecord): boolean => !r.old_code && ['stale', 'dirty'].includes(proofState(r, hash).state);

  const lines: string[] = [];
  let left = 0;
  // command -> the rows it proved that are out of date; a command runs once however many rows it served
  const commands = new Map<string, Set<string>>();
  const manual = new Map<string, { row: string; rec: RunRecord }>();
  const files = new Map<string, { row: string; rec: RunRecord }>();
  for (const ev of model.byRole.evidence_required ?? []) {
    const proofs = latestProofs(ev.id, records);
    if (proofs.length === 0) { lines.push(`${ev.id} has no proof yet`); left++; continue; }
    for (const p of proofs) {
      if (!outOfDate(p) || redFirst(p)) continue;
      if (p.kind === 'run') {
        const key = p.command ?? '';
        (commands.get(key) ?? commands.set(key, new Set()).get(key) as Set<string>).add(ev.id);
      } else if (p.kind === 'manual') manual.set(`${ev.id}|${p.steps}`, { row: ev.id, rec: p });
      else files.set(`${ev.id}|${p.file_sha256}`, { row: ev.id, rec: p });
    }
  }
  if (commands.size === 0 && manual.size === 0 && files.size === 0 && lines.length === 0) {
    await syncEvidence(o, ''); // an attach made since the last sync is written into the evidence file
    return { lines: ['nothing to re-run: every proof is for the current change'], exit: 0 };
  }

  const tailLines = Number(getSetting(o.settings, 'pr.evidence.tail_lines') ?? 20);
  for (const [command, rowSet] of commands) {
    const rows = [...rowSet];
    try {
      const r = await captureRun({ root, packetDir: o.dir, packet: o.packet, remote, rows, argv: splitCommand(command), allowDirty: false, tailLines });
      lines.push(`rerun ${rows.join(',')}: ${command} -> exit ${r.exitCode} (${r.record.id})`);
      if (r.exitCode !== 0) left++;
    } catch (e) {
      if (!(e instanceof CommandRefusedError || e instanceof DirtyTreeError)) throw e;
      lines.push(`rerun ${rows.join(',')}: ${command} -> refused: ${e.message.split('\n')[0]}`);
      left++;
    }
  }
  for (const { row } of manual.values()) { lines.push(`${row} manual check: kg change evidence manual --row ${row} (a person records it)`); left++; }
  for (const { row, rec } of files.values()) {
    lines.push(`${row} attached file ${fileLabel(rec.file_name ?? '')}: kg change evidence attach --row ${row} --steps ${shellQuote(rec.steps ?? '')} <file>`);
    left++;
  }
  await syncEvidence(o, '');
  return { lines, exit: left === 0 ? 0 : 1 };
}
