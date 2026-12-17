/**
 * `kg pr status --resume` (Epic knowle-zs1ifqo, BR-2): after a restart, the ticked tasks that no longer hold. Pure over an
 * opened, parsed packet: it lists, it never unticks and never writes.
 *  - the text of an item the task serves changed since the tick snapshot, or the item is gone;
 *  - the task's proof is stale, failing or missing (W4 judged as `kg pr tick` judges it);
 *  - the task is ticked in the file but the packet holds no tick record (ticked by hand).
 */
import type { Opened } from './packet-store.js';
import { checkTick } from './lint.js';
import { sha256Hex, type DiffHash } from './diff-hash.js';

/** `untick` is true when the task itself must be unticked: its served items changed or are gone, or it was ticked by hand. A task with proof reasons only is fixed by `kg change evidence rerun`. */
export interface ResumeItem { tid: string; text: string; reasons: string[]; untick: boolean }

export function resumeList(o: Opened, diff: DiffHash | null): ResumeItem[] {
  const model = o.model;
  if (!model) return [];
  const out: ResumeItem[] = [];
  for (const t of (model.byRole.tasks ?? []).filter(x => x.checked)) {
    const reasons: string[] = [];
    let untick = false;
    const tick = o.packet.ticks?.[t.id];
    if (!tick) { reasons.push('ticked by hand (the packet holds no tick record)'); untick = true; }
    else {
      for (const [id, was] of Object.entries(tick.served)) {
        const now = model.byId.get(id);
        if (!now) { reasons.push(`${id} is gone`); untick = true; }
        else if (sha256Hex(now.text) !== was) { reasons.push(`${id} changed since the tick`); untick = true; }
      }
    }
    for (const v of checkTick(o, t, diff).violations.filter(x => x.rule === 'W4')) reasons.push(`proof ${v.reason}`);
    if (reasons.length) out.push({ tid: t.id, text: t.text, reasons, untick });
  }
  return out;
}

/** `T-2.1 <text>: <reason>; <reason> | kg change tick T-2.1 --undo`, or `| kg change evidence rerun` for a task with proof reasons only. */
export const resumeLine = (i: ResumeItem): string => `${i.tid} ${i.text}: ${i.reasons.join('; ')} | ${i.untick ? `kg change tick ${i.tid} --undo` : 'kg change evidence rerun'}`;

/** The one header line of `kg change status --resume` when `n` ticked tasks no longer hold. */
export const resumeHeader = (n: number, packetId: string): string => `resume: ${n} ticked task(s) of ${packetId} no longer hold: untick, prove and tick each one marked --undo; for the others re-run the proofs`;
