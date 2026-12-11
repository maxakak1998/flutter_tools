/**
 * What `issue_show` adds for a bead that has a packet on this machine (U6b): the evidence files attached to it, read
 * from the local packet folder (`state/pr/<id>/`: the ledger and the evidence folder). Never an error: no packet, an
 * unreadable folder or a broken ledger just means no `evidence` key. Nothing is stored; the daemon is not involved.
 */
import { existsSync } from 'fs';
import { join } from 'path';
import { evidenceFilePath, fileProofs, loadLedger } from './evidence.js';
import { listPackets } from './packet-store.js';

export interface EvidenceFileView { rows: string[]; file: string; kind: string; sha256: string; bytes: number; steps: string; on_disk: boolean }
export interface PacketEvidenceView { packet: string; branch: string; /** Absolute path of the packet's evidence folder. */ folder: string; files: EvidenceFileView[] }

export function beadEvidence(kgDir: string, beadRef: string): PacketEvidenceView[] {
  const out: PacketEvidenceView[] = [];
  try {
    for (const e of listPackets(kgDir)) {
      if (!e.packet || e.packet.bead.ref !== beadRef) continue;
      const bySha = new Map<string, EvidenceFileView>();
      for (const p of fileProofs(loadLedger(e.dir).records)) {
        const path = evidenceFilePath(e.dir, p.rec);
        if (!path) continue; // an unsafe recorded name is never shown or read (M2)
        const sha = p.rec.file_sha256 ?? '';
        const cur = bySha.get(sha);
        if (cur) { if (!cur.rows.includes(p.row)) cur.rows.push(p.row); continue; }
        const file = p.rec.file_name ?? '';
        bySha.set(sha, { rows: [p.row], file, kind: p.rec.file_kind ?? '', sha256: sha.slice(0, 12), bytes: p.rec.file_bytes ?? 0, steps: p.rec.steps ?? '', on_disk: existsSync(path) });
      }
      out.push({ packet: e.id, branch: e.packet.branch, folder: join(e.dir, 'evidence'), files: [...bySha.values()] });
    }
  } catch { /* no view */ }
  return out;
}
