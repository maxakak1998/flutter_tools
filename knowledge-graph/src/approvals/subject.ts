/**
 * What an approval is about (board-approvals, choice 4): a hash that says which version the owner answered, the text the
 * owner read, and the work the record belongs to. The hash decides whether an answer still counts.
 */
import { join } from 'path';
import { existsSync, readFileSync } from 'fs';
import { sha256Hex, packetDiffHash } from '../pr/diff-hash.js';
import { epicKeyOfText, textHash } from '../pr/agent-review.js';
import { epicText } from '../pr/render.js';
import { readBead } from '../pr/bead.js';
import { packetHash } from '../pr/validation-rules.js';
import { fileDeclaring, type RolesFile } from '../pr/templates.js';
import { getSetting } from '../pr/settings.js';
import type { Opened } from '../pr/packet-store.js';
import type { ApprovalPoint, RecheckChoice } from '../pr/config.js';
import { answeredHash, type CheckState } from '../pr/repeat-stop.js';

export interface Subject { hash: string; text?: string; url?: string }
export interface Asked { work: string; bead: string; packet: string; subject: Subject }

/** Epic: the Epic key (the key `currentEpicRecord` compares) and the Epic text. */
export function epicSubject(roles: RolesFile | undefined, title: string, description: string): Subject {
  const text = epicText(roles as RolesFile, title, description);
  const key = epicKeyOfText(text, roles) ?? sha256Hex(text);
  return { hash: `sha256:${key}`, text };
}

/** Output contract: the text hash the output review record uses, and the text. */
export function outputSubject(text: string): Subject {
  return { hash: textHash(text), text };
}

/** Hand-over: the packet hash and the diff hash together; the change address (if the packet has one) and ACCOUNT.md as the copy. */
export function handoverSubject(ph: string, dh: string, url?: string, account?: string): Subject {
  return { hash: `sha256:${sha256Hex(`${ph}:${dh}`)}`, ...(account !== undefined ? { text: account } : {}), ...(url ? { url } : {}) };
}

/** Release: the `<channel>:<full commit id>` string; the view-file text (the commits) is the copy. */
export function releaseSubject(subject: string, viewText?: string): Subject {
  return { hash: `sha256:${sha256Hex(subject)}`, ...(viewText !== undefined ? { text: viewText } : {}) };
}

/** The subject of an opened packet's epic, output or handover as it stands now; null when it cannot be read (no bead, no output file). */
export async function packetSubject(o: Opened, point: Exclude<ApprovalPoint, 'release'>, sessionId: string): Promise<Asked | null> {
  const base = { bead: o.packet.bead.ref, packet: o.packet.id };
  if (point === 'epic') {
    const { bead } = await readBead(o.project, o.packet.bead.ref, sessionId);
    return bead ? { ...base, work: o.packet.bead.ref, subject: epicSubject(o.set.roles[o.set.set.bead], bead.title, bead.description) } : null;
  }
  if (point === 'output') {
    const name = fileDeclaring(o.set, 'requirements');
    const path = name ? join(o.dir, `${name}.md`) : '';
    return path && existsSync(path) ? { ...base, work: o.packet.id, subject: outputSubject(readFileSync(path, 'utf-8')) } : null;
  }
  const beadSha = (await readBead(o.project, o.packet.bead.ref, sessionId)).bead?.contentSha256 ?? null;
  const ph = packetHash(o, beadSha);
  let dh = '';
  try { dh = packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet).hash; } catch { return null; }
  const account = o.set.set.account;
  const accountPath = account ? join(o.dir, `${account}.md`) : '';
  return { ...base, work: o.packet.id, subject: handoverSubject(ph, dh, o.packet.change?.url || undefined, accountPath && existsSync(accountPath) ? readFileSync(accountPath, 'utf-8') : undefined) };
}

const short = (t: string): string => (t.length <= 300 ? t : `${t.slice(0, 300)}...`);

/** `recheck`: the hash of the answered checks, and the text the person reads (BR-4 to BR-6). */
export function recheckSubject(o: Opened, s: CheckState, choice: RecheckChoice): Subject {
  const way = choice.way === 'split' ? `split ${choice.ids.join(', ')} off into a packet of its own. kg checks that it left ${s.contractName}; it does not check the second packet`
    : choice.way === 'limit' ? `accept this limit, written word for word into the Epic and ${s.contractName}: "${choice.sentence}"`
      : 'go on: check again with nothing else changed by this answer';
  const text = [
    `${o.packet.title} (packet ${o.packet.id})`,
    `${s.answered} answered checks, ${s.failedChecks} failed.`,
    ...(s.changed ? [`verdicts.jsonl was removed or changed after kg wrote it; the numbers come from the lines that are left.`] : []),
    // before the list of requirements, so a long list cannot cut them off the stored text
    `The agent proposes: ${way}.`,
    'A yes allows one more code check. A no can say why and name another of the three ways (split, limit, go on).',
    ...[...s.fails].flatMap(([id, n]) => [
      `${id} failed ${n}: ${short(s.requirements.get(id)?.text ?? `no longer in ${s.contractName}`)}`,
      `  last reason: ${short(s.reasons.get(id) ?? '')}`,
    ]),
  ].join('\n');
  return { hash: answeredHash(s.history), text };
}
