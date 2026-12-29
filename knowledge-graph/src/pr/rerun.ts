/**
 * `kg change evidence rerun` (Epic knowle-sihi315, BR-9, BR-10): after an install, a rebase or a new commit, re-run each
 * out-of-date recorded test command once, and list what only a person can redo (a manual check, an attached file).
 * A red-first run (a failing run a problem line of the task file names, kept on purpose) is left alone.
 */
import { captureRun, ciAskTemplate, loadLedger, latestProofs, proofState, ciNotGreen, ciNamesPart, proofTemplate, splitCommand, syncEvidence, fileLabel, unfitFolder, CommandRefusedError, DirtyTreeError, type RunRecord } from './evidence.js';
import { packetDiffHash, proofHead, isDirty } from './diff-hash.js';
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

  const d = packetDiffHash(root, remote, o.packet);
  const hash = d.hash;
  const records = loadLedger(o.dir).records;
  const named = (model.byRole.problems ?? []).map(p => p.text).join('\n');
  // a CI proof that is not green is never a test kept red: lint E8 asks for a problem line that names each failed run
  const redFirst = (r: RunRecord): boolean => r.kind === 'run' && r.exit_code !== 0 && !ciNotGreen(r) && !r.ci_run && named.includes(r.id);
  // out of date = the shared judge says stale or dirty; a proof of the old code is never re-run or listed: no run of today can show it again
  const outOfDate = (r: RunRecord): boolean => !r.old_code && ['stale', 'dirty'].includes(proofState(r, hash, proofHead(root, o.packet, d, r.ci_head_sha)).state); // proofHead: what a CI proof must have tested

  // a CI proof is never run again (it would only read the same run): out of date, or failed through a commit mismatch, or not green, it is listed with the CI line
  const ciFailed = (r: RunRecord): boolean => !r.old_code && ((!!r.ci_head_sha && r.ci_head_sha !== r.head_sha) || ciNotGreen(r)) && proofState(r, hash).state === 'failed';
  const ciLines = new Set<string>();
  const ciLine = (row: string, template: string, p?: RunRecord): string => `${row} CI run: needs a CI run of ${proofHead(root, o.packet, d).slice(0, 7)} (push it first if it is not pushed), then kg change evidence run --row ${row} -- ${template}`
    // a marker proof names a script whose answer may stay a refusal: the test run here is the other way, once this record no longer counts
    + (p?.ci_run ? `; or run the test here and kg change evidence retire ${p.id} --reason TEXT` : '');
  const lines: string[] = [];
  let left = 0;
  // command -> the rows it proved that are out of date; a command runs once however many rows it served
  const commands = new Map<string, Set<string>>();
  const manual = new Map<string, { row: string; rec: RunRecord }>();
  const files = new Map<string, { row: string; rec: RunRecord }>();
  for (const ev of model.byRole.evidence_required ?? []) {
    const proofs = latestProofs(ev.id, records);
    if (proofs.length === 0) {
      // a row whose text names `gh run view` waits for a CI run: only a push can give it one, so it does not fail the rerun
      if (/\bgh run view\b/.test(ev.text)) { ciLines.add(ciLine(ev.id, 'gh run view <run id> --exit-status --json headSha,conclusion')); continue; }
      lines.push(`${ev.id} has no proof yet`); left++; continue;
    }
    for (const p of proofs) {
      const template = p.kind === 'run' ? proofTemplate(p) : null;
      if (template && !redFirst(p) && (outOfDate(p) || ciFailed(p))) {
        // an answer with no result, or a command of a job or attempt: the recorded command cannot prove the row, and the new proof does not replace this one
        ciLines.add(p.ci_conclusion === null || (p.ci_conclusion !== undefined && ciNamesPart(p.command)) ? `${ciLine(ev.id, ciAskTemplate(p.command) as string)}, then kg change evidence retire ${p.id} --reason TEXT` : ciLine(ev.id, template, p));
        continue;
      }
      if (!outOfDate(p) || redFirst(p)) continue;
      if (p.kind === 'run') {
        const key = p.command ?? '';
        (commands.get(key) ?? commands.set(key, new Set()).get(key) as Set<string>).add(ev.id);
      } else if (p.kind === 'manual') manual.set(`${ev.id}|${p.steps}`, { row: ev.id, rec: p });
      else files.set(`${ev.id}|${p.file_sha256}`, { row: ev.id, rec: p });
    }
  }
  if (commands.size === 0 && manual.size === 0 && files.size === 0 && ciLines.size === 0 && lines.length === 0) {
    await syncEvidence(o, ''); // an attach made since the last sync is written into the evidence file
    return { lines: ['nothing to re-run: every proof is for the current change'], exit: 0 };
  }

  const tailLines = Number(getSetting(o.settings, 'pr.evidence.tail_lines') ?? 20);
  // knowle-h0coq7c: a proof made in a folder that cannot prove a merged change would not count, so no command is run there
  const unfit = commands.size ? unfitFolder(root, remote, o.packet, d) : null;
  if (unfit) {
    const end = `commit ${unfit.end.slice(0, 7)}`;
    const [why, need] = unfit.holds
      ? [`holds ${end} and also local commits with changes of its own`, 'without such changes']
      : [`does not hold ${end}, the end of the merged change`, 'that holds it'];
    lines.push(`${root} ${why}; nothing was re-run | fix: run it in a checkout of ${unfit.own.range.targetRef} ${need}`);
    left++;
  }
  for (const [command, rowSet] of unfit ? [] : commands) {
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
  for (const l of ciLines) lines.push(l); // a CI line is a wait for a run, not work left for this rerun: it does not count
  for (const { row } of manual.values()) { lines.push(`${row} manual check: kg change evidence manual --row ${row} (a person records it)`); left++; }
  for (const { row, rec } of files.values()) {
    lines.push(`${row} attached file ${fileLabel(rec.file_name ?? '')}: kg change evidence attach --row ${row} --steps ${shellQuote(rec.steps ?? '')} /tmp/${o.packet.id}-${row}-${fileLabel(rec.file_name ?? '')}`);
    left++;
  }
  if (!unfit) await syncEvidence(o, ''); // a refusal leaves the proof file as it is
  return { lines, exit: left === 0 ? 0 : 1 };
}
