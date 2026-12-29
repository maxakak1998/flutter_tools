/**
 * `kg pr review --person` (Epic knowle-0579qjm, BR-4): the person's single review of an urgent packet, before merge.
 * It is recorded only from a hook record (src/pr/person-prompt.ts) made after the hand-over export, and bound to the
 * packet hash and diff hash the export described, so a later change to either makes the gate fail again (rule U2).
 */
import { getSetting } from './settings.js';
import { packetDiffHash } from './diff-hash.js';
import { readBead } from './bead.js';
import { packetHash } from './gate.js';
import { updatePacket, type Opened } from './packet-store.js';
import { latestAfter } from './person-prompt.js';
import { replyAnswer } from '../approvals/words.js';

export const REVIEW_FIX = 'show the person the hand-over message (the four files, the proofs and the change); after their reply, kg change review --person';

export class ReviewRefusal extends Error {}

/** Record the review, or throw a ReviewRefusal whose message ends with `| fix: ...`. Writes nothing on a refusal. */
export async function recordReview(o: Opened, rootSession: string, sessionId: string, env: NodeJS.ProcessEnv = process.env): Promise<{ words: string; at: string }> {
  const p = o.packet;
  if (!p.urgent) throw new ReviewRefusal(`${p.id} is not an urgent packet; only an urgent packet takes a person review | fix: none needed`);
  const at = p.handed_over?.at ?? '';
  if (!at) throw new ReviewRefusal(`${p.id} has no hand-over yet | fix: kg change export (then show the person the hand-over message)`);
  const rec = rootSession ? latestAfter(rootSession, at, env) : null;
  if (!rec) throw new ReviewRefusal(`no prompt of the person after the hand-over at ${at} for this session | fix: ${REVIEW_FIX}`);
  if (replyAnswer(rec.words) !== 'approve') {
    const said = rec.words.replace(/\s+/g, ' ').trim().slice(0, 80);
    throw new ReviewRefusal(`the person's newest message after the hand-over is not a plain yes: "${said}" | fix: after a no or a wish for changes, change the work and run kg change export again; after an unclear answer, ask the person for a plain "ok", then run kg change review --person`);
  }
  const beadSha = (await readBead(o.project, p.bead.ref, sessionId)).bead?.contentSha256 ?? null;
  const ph = packetHash(o, beadSha);
  const dh = packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), p).hash;
  if (ph !== p.handed_over.packet_hash || dh !== p.handed_over.diff_hash) {
    throw new ReviewRefusal(`the packet or the diff changed since the hand-over | fix: kg change export again, show the person the new message, then kg change review --person`);
  }
  updatePacket(o.dir, d => { d.review = { words: rec.words, at: rec.at, sha256: rec.sha256, packet_hash: ph, diff_hash: dh }; });
  return { words: rec.words, at: rec.at };
}
