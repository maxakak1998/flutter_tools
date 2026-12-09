/** `kg pr status` (spec 4.1, 4.3): the packet's state slot by slot, folded from lint --complete. */
import type { Opened } from './packet-store.js';
import type { Violation } from './lint.js';

export interface SlotState { n: number; name: string; state: string; problems: number }

export function slotStates(o: Pick<Opened, 'set' | 'modeFiles'>, violations: Violation[]): { slots: SlotState[]; other: number } {
  const bead = o.set.set.bead;
  const used = new Set<Violation>();
  const slots = o.modeFiles.map((name, i) => {
    const lbl = `${name}.md`;
    const mine = violations.filter(v => v.file === lbl || (name === bead && v.file === 'packet.json' && /^B[134]$/.test(v.rule)));
    mine.forEach(v => used.add(v));
    const missing = mine.some(v => v.rule === 'P1' || v.rule === 'B1');
    return { n: i + 1, name, state: missing ? 'missing' : mine.length ? `${mine.length} problems` : 'ok', problems: mine.length };
  });
  return { slots, other: violations.filter(v => !used.has(v)).length };
}
