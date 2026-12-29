/**
 * `kg pr stamp <SLOT>` (spec 5.3): record who wrote a slot's file, or the bead for the bead's slot,
 * in packet.json `provenance`. The model is never guessed: the session transcript (best effort; Claude
 * Code's private format, any read failure falls through), else --model (self-reported), else `unknown`.
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { sha256Hex } from './diff-hash.js';
import { readBead } from './bead.js';
import { updatePacket, type Opened } from './packet-store.js';

export interface ProvenanceEntry {
  producer: 'session' | 'person' | 'runner';
  runner: string;
  model: string;
  model_source: 'transcript' | 'self-reported' | 'runner' | 'none';
  session_id: string;
  at: string;
  sha256: string;
  launcher?: string; // only when a runner wrote the file (spec 5.2)
}

export class StampError extends Error {}

/** The model of the last assistant row of `~/.claude/projects/<any>/<session id>.jsonl`, or null. */
export function transcriptModel(home: string, sessionId: string): string | null {
  if (!sessionId) return null;
  const root = join(home, '.claude', 'projects');
  let dirs: string[];
  try { dirs = readdirSync(root); } catch { return null; }
  for (const d of dirs) {
    const file = join(root, d, `${sessionId}.jsonl`);
    if (!existsSync(file)) continue;
    try {
      const lines = readFileSync(file, 'utf-8').split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].trim()) continue;
        let row: { type?: string; model?: unknown; message?: { model?: unknown } };
        try { row = JSON.parse(lines[i]); } catch { continue; }
        const m = row.type === 'assistant' ? (row.message?.model ?? row.model) : undefined;
        if (typeof m === 'string' && m) return m;
      }
    } catch { return null; }
    return null;
  }
  return null;
}

function fileSha(o: Pick<Opened, 'dir'>, slot: string): string | null {
  const p = join(o.dir, `${slot}.md`);
  return existsSync(p) ? sha256Hex(readFileSync(p, 'utf-8')) : null;
}

export async function stampSlot(o: Opened, slot: string, opts: { person: boolean; model?: string; sessionId: string; home: string; now?: Date }): Promise<ProvenanceEntry> {
  if (!o.modeFiles.includes(slot)) throw new StampError(`${slot} is not a slot of mode ${o.packet.mode} (${o.modeFiles.join(', ')})`);
  const sha = slot === o.set.set.bead
    ? (await readBead(o.project, o.packet.bead.ref, opts.sessionId)).bead?.contentSha256 ?? null
    : fileSha(o, slot);
  if (!sha) throw new StampError(`${slot}: nothing to stamp (its file or the bead is missing)`);
  const person = opts.person || !opts.sessionId;
  const fromTranscript = person ? null : transcriptModel(opts.home, opts.sessionId);
  const entry: ProvenanceEntry = {
    producer: person ? 'person' : 'session',
    runner: '',
    model: fromTranscript ?? opts.model ?? 'unknown',
    model_source: fromTranscript ? 'transcript' : opts.model ? 'self-reported' : 'none',
    session_id: person ? '' : opts.sessionId,
    at: (opts.now ?? new Date()).toISOString(),
    sha256: sha,
  };
  o.packet = updatePacket(o.dir, p => { p.provenance[slot] = entry; });
  return entry;
}

/** `info: P4 <file>: edited since stamped` for every slot whose content no longer matches its stamp (spec 5.3, 9.1). */
export function stampDrift(o: Pick<Opened, 'dir' | 'modeFiles' | 'packet' | 'set'>, beadSha: string | null): string[] {
  const lines: string[] = [];
  for (const slot of o.modeFiles) {
    const e = o.packet.provenance[slot] as Partial<ProvenanceEntry> | undefined;
    if (!e?.sha256) continue;
    const isBead = slot === o.set.set.bead;
    const now = isBead ? beadSha : fileSha(o, slot);
    if (now && now !== e.sha256) lines.push(`info: P4 ${isBead ? `bead ${o.packet.bead.ref}` : `${slot}.md`}: edited since stamped`);
  }
  return lines;
}
