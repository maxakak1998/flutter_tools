/**
 * The media of a bead on kg board (packet board-approval-media): which pictures, recordings and PDFs a panel lists, and the
 * one check that decides which file `/media` may send. Read only and daemon free, like the reader. A file is handed out only
 * when its name is in the listing of the attachment folder or of a packet's `evidence/` folder (a listing holds no `..` and
 * no `/`) and its real path is still inside that folder, so nothing the address says is ever used as a path of its own.
 */
import { createReadStream, readFileSync, readdirSync, realpathSync, statSync } from 'fs';
import type { ServerResponse } from 'http';
import { extname, join, relative } from 'path';
import { pipeline } from 'stream';
import { fileKindOf, fileLabel, fileProofs, isSafeEvidenceName, loadLedger, EVIDENCE_DIR, type RunRecord } from '../pr/evidence.js';
import { packetsDir } from '../pr/packet-store.js';
import type { ProjectState } from './reader.js';

export type MediaKind = 'image' | 'video' | 'file';
/** `packet` is empty for an attachment; `file` is the name in its folder, empty when no copy of it was ever here. */
export interface MediaItem { packet: string; file: string; kind: MediaKind; name: string; notes: string[]; present: boolean }

/** The types the board names; every other extension is a download. None of them can carry a script. */
const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', pdf: 'application/pdf',
};

const extOf = (name: string): string => extname(name).slice(1).toLowerCase();
const isMedia = (name: string): boolean => fileKindOf(name) === 'image' || fileKindOf(name) === 'video' || extOf(name) === 'pdf';
const mediaKind = (name: string): MediaKind => {
  const type = TYPES[extOf(name)] ?? '';
  return type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : 'file';
};
const list = (dir: string): string[] => { try { return readdirSync(dir); } catch { return []; } };

/** The path of a media file the board may send: in the attachment folder (`packet` empty) or a packet's `evidence/`; else null. */
export function mediaPath(folder: string, packet: string, file: string): string | null {
  const kgDir = join(folder, '.knowledge-graph');
  if (!isMedia(file) || (packet !== '' && !list(packetsDir(kgDir)).includes(packet))) return null;
  const parts = packet === '' ? ['attachments'] : [relative(kgDir, packetsDir(kgDir)), packet, EVIDENCE_DIR];
  if (!list(join(kgDir, ...parts)).includes(file)) return null;
  const path = join(kgDir, ...parts, file);
  try {
    // a link below .knowledge-graph is refused; a .knowledge-graph that is itself a link resolves on both sides
    return realpathSync(path) === join(realpathSync(kgDir), ...parts, file) && statSync(path).isFile() ? path : null;
  } catch { return null; }
}

/** The `filename` an attachment was added with; '' when its sync file is missing or unreadable. */
function attachedName(kgDir: string, sha: string): string {
  try {
    const name = (JSON.parse(readFileSync(join(kgDir, 'sync', 'attachments', `${sha}.json`), 'utf-8')) as { filename?: unknown }).filename;
    return typeof name === 'string' ? name : '';
  } catch { return ''; }
}

/**
 * The media of a bead: its attachments in `attachment_refs` order, then the captures its packet's proof table counts, one item
 * per file content. `packet` is the packet a question names ('' for a bead panel): the captures of another packet are left out.
 */
export function mediaItems(s: ProjectState, ref: string, packet: string): MediaItem[] {
  const folder = s.project.folder;
  const bySha = new Map<string, MediaItem>();
  const attached = list(join(s.kgDir, 'attachments'));
  for (const raw of s.beads.get(ref)?.attachment_refs ?? []) {
    const bar = raw.indexOf('|');
    const sha = bar === -1 ? raw : raw.slice(0, bar);
    const caption = bar === -1 ? '' : raw.slice(bar + 1);
    if (!/^[0-9a-f]{64}$/.test(sha) || bySha.has(sha)) continue;
    const file = attached.find(n => n.startsWith(`${sha}.`)) ?? '';
    if (file && !isMedia(file)) continue;
    const name = attachedName(s.kgDir, sha) || file || sha.slice(0, 8);
    bySha.set(sha, { packet: '', file, kind: mediaKind(file || name), name, notes: caption ? [caption] : [], present: !!file && mediaPath(folder, '', file) !== null });
  }
  const pkt = s.packets.get(ref);
  if (pkt && (!packet || packet === pkt.id)) {
    const rows = new Map<RunRecord, string[]>();
    for (const p of fileProofs(loadLedger(pkt.dir).records)) rows.set(p.rec, [...(rows.get(p.rec) ?? []), p.row]);
    for (const [rec, ids] of rows) {
      if (!isSafeEvidenceName(rec.file_name)) continue;
      const file = rec.file_name.slice(EVIDENCE_DIR.length + 1);
      if (!isMedia(file)) continue;
      const sha = rec.file_sha256 ?? file;
      const note = `${ids.join(', ')}${rec.old_code ? ' (before the change)' : ''}: ${rec.steps ?? ''}`;
      const present = mediaPath(folder, pkt.id, file) !== null;
      const item = bySha.get(sha);
      if (!item) { bySha.set(sha, { packet: pkt.id, file, kind: mediaKind(file), name: fileLabel(rec.file_name), notes: [note], present }); continue; }
      item.notes.push(note);
      // the item opens the first copy that is here
      if (!item.present && present) Object.assign(item, { packet: pkt.id, file, kind: mediaKind(file), present });
    }
  }
  return [...bySha.values()];
}

/** The bytes of one `Range: bytes=a-b | a- | -n`; 'past' when it starts after the end; null (the whole file) for any other text. */
function rangeOf(header: string | undefined, size: number): { start: number; end: number } | 'past' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  if (m[1] && m[2] && Number(m[2]) < start) return null;
  if (start >= size) return 'past';
  return { start, end: m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1 };
}

/** Stream a file `mediaPath` gave. A file that ends or fails early closes the connection; a client that leaves closes the file. */
export function sendMedia(res: ServerResponse, path: string, range: string | undefined): void {
  const size = statSync(path).size;
  const file = path.slice(path.lastIndexOf('/') + 1);
  const type = TYPES[extOf(file)];
  const headers: Record<string, string | number> = {
    'Content-Type': type ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'no-referrer', 'Cache-Control': 'private, max-age=3600', 'Accept-Ranges': 'bytes',
    ...(type ? {} : { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file)}` }),
  };
  const part = rangeOf(range, size);
  if (part === 'past') { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}`, 'Content-Length': 0 }); res.end(); return; }
  const start = part ? part.start : 0;
  const length = part ? part.end - part.start + 1 : size;
  res.writeHead(part ? 206 : 200, { ...headers, 'Content-Length': length, ...(part ? { 'Content-Range': `bytes ${part.start}-${part.end}/${size}` } : {}) });
  if (length === 0) { res.end(); return; }
  const socket = res.socket;
  const stream = createReadStream(path, { start, end: start + length - 1 });
  // the length was promised in the header: a short file leaves the client waiting unless the connection is closed
  pipeline(stream, res, err => { if (err || stream.bytesRead < length) socket?.destroy(); });
}
