/**
 * `kg pr list` (spec 4.1, Epic knowle-uwl16pz R-3): the packets of this machine, one row each. Read only: it opens no
 * bead, runs no lint and calls no daemon. A slot is `ok` when its file is in the packet folder (the bead slot: when the
 * packet names a bead) and `missing` when it is not; the problems inside a file are `kg pr status`.
 */
import { existsSync } from 'fs';
import { join } from 'path';
import { listPackets } from './packet-store.js';

export interface ListRow {
  id: string;
  branch: string;
  target: string;
  bead: string;
  slots: { name: string; state: 'ok' | 'missing' }[];
  /** Set when the packet folder cannot be read; the other fields are then empty. */
  error?: string;
}

/** Rows sorted by packet id; `beadSlot` is the template set's bead slot name (no file), `bead` keeps only that bead's packets. */
export function listRows(kgDir: string, o: { beadSlot: string | null; bead?: string }): ListRow[] {
  const rows: ListRow[] = [];
  for (const e of listPackets(kgDir)) {
    if (!e.packet) {
      if (!o.bead) rows.push({ id: e.id, branch: '', target: '', bead: '', slots: [], error: e.error ?? 'unreadable' });
      continue;
    }
    if (o.bead && e.packet.bead.ref !== o.bead) continue;
    const slots = e.packet.template.files.map(name => ({
      name,
      state: (name === o.beadSlot ? !!e.packet?.bead.ref : existsSync(join(e.dir, `${name}.md`))) ? 'ok' as const : 'missing' as const,
    }));
    rows.push({ id: e.id, branch: e.packet.branch, target: e.packet.target, bead: e.packet.bead.ref, slots });
  }
  return rows;
}

export function formatRow(r: ListRow): string {
  if (r.error) return `${r.id}  unreadable: ${r.error}`;
  return `${r.id}  ${r.branch} -> ${r.target}  bead ${r.bead}  ${r.slots.map(s => `${s.name} ${s.state}`).join(', ')}`;
}
