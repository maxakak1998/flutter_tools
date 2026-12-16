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

export interface ResumeItem { tid: string; text: string; reasons: string[] }

export function resumeList(o: Opened, diff: DiffHash | null): ResumeItem[] {
  const model = o.model;
  if (!model) return [];
  const out: ResumeItem[] = [];
  for (const t of (model.byRole.tasks ?? []).filter(x => x.checked)) {
    const reasons: string[] = [];
    const tick = o.packet.ticks?.[t.id];
    if (!tick) reasons.push('ticked by hand (the packet holds no tick record)');
    else {
      for (const [id, was] of Object.entries(tick.served)) {
        const now = model.byId.get(id);
        if (!now) reasons.push(`${id} is gone`);
        else if (sha256Hex(now.text) !== was) reasons.push(`${id} changed since the tick`);
      }
    }
    for (const v of checkTick(o, t, diff).violations.filter(x => x.rule === 'W4')) reasons.push(`proof ${v.reason}`);
    if (reasons.length) out.push({ tid: t.id, text: t.text, reasons });
  }
  return out;
}

/** `T-2.1 <text>: <reason>; <reason> | kg pr tick T-2.1 --undo` */
export const resumeLine = (i: ResumeItem): string => `${i.tid} ${i.text}: ${i.reasons.join('; ')} | kg change tick ${i.tid} --undo`;
