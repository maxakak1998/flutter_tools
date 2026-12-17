/**
 * GitLab evidence uploads (knowle-og86vs4 R-3 to R-5). A proof file the change text links (not shown inline) cannot open on GitLab by a
 * `./evidence/` path, so the export prints one `glab api` upload command per file; the person runs them, their answers go to a file, and
 * `kg change export --uploads <file>` reads that file here and keeps each answer's `url` in packet.json. The KG starts no host process
 * and reads no token (D12): it only reads the file it is given.
 */
import { existsSync } from 'fs';
import type { BodyFile } from './pr-body.js';
import { isInlined } from './pr-body.js';
import { isSafeEvidenceName } from './evidence.js';

/** One kept answer of the host's upload API, bound to the content it was made for. */
export interface UploadRecord { file_name: string; sha256: string; url: string; at: string }
export interface UploadFault { n: number; line: number; what: string }

/** The proof files the GitLab body links instead of showing: every one except a text file shown inline. */
export const linkedFiles = (files: BodyFile[]): BodyFile[] => files.filter(f => isSafeEvidenceName(f.rec.file_name) && !isInlined(f));

/** The kept address of a file whose content is still the one that was uploaded, or ''. */
export function keptUrl(kept: UploadRecord[] | undefined, f: BodyFile): string {
  return (kept ?? []).find(u => u.file_name === f.rec.file_name && u.sha256 === (f.rec.file_sha256 ?? ''))?.url ?? '';
}

/**
 * The answers of `glab api .../uploads`, appended one after another: JSON objects with white space or nothing between them
 * (`}{` is two answers). Stops at the first fault: an object with no string `url` (glab's error object), or text that is not an object.
 */
export function parseAnswers(text: string): { urls: string[]; fault?: UploadFault } {
  const urls: string[] = [];
  const lineAt = (pos: number): number => text.slice(0, pos).split('\n').length;
  let i = 0;
  for (;;) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (i >= text.length) return { urls };
    const fault = (what: string): { urls: string[]; fault: UploadFault } => ({ urls, fault: { n: urls.length + 1, line: lineAt(i), what } });
    if (text[i] !== '{') return fault('text that is not a JSON object');
    let depth = 0; let inString = false; let escaped = false; let end = -1;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inString) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') inString = false; continue; }
      if (c === '"') inString = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) { end = j; break; }
    }
    if (end < 0) return fault('an object that is never closed');
    let obj: unknown;
    try { obj = JSON.parse(text.slice(i, end + 1)); } catch { return fault('text that is not a JSON object'); }
    const url = (obj as { url?: unknown }).url;
    if (typeof url !== 'string' || !url) return fault('an object with no url field');
    urls.push(url);
    i = end + 1;
  }
}

const decoded = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };
/** GitLab stores an upload under its file name with each character outside letters, digits, `.`, `_`, `-`, `+` replaced by `_`. */
const stored = (name: string): string => name.replace(/[^A-Za-z0-9._+-]/g, '_');

/**
 * Match each answer to the linked file whose base name equals the (decoded) last path segment of its url, or equals it after GitLab's
 * stored-name rule. Two files for one answer: an info line, neither matches. A later answer for a file replaces the earlier. An answer
 * for no linked file is an info line.
 */
export function matchAnswers(urls: string[], linked: BodyFile[], now: string): { records: UploadRecord[]; info: string[] } {
  const byFile = new Map<string, UploadRecord>();
  const info: string[] = [];
  for (const url of urls) {
    const segment = decoded(url.split(/[?#]/)[0].split('/').pop() ?? '');
    const hits = linked.filter(f => { const base = (f.rec.file_name ?? '').replace(/^evidence\//, ''); return base === segment || stored(base) === segment; });
    if (hits.length === 0) { info.push(`info: uploads: ${segment} is not linked by the change text; ignored`); continue; }
    if (hits.length > 1) { info.push(`info: uploads: ${segment} fits ${hits.length} linked files; it matches none of them`); continue; }
    const f = hits[0];
    byFile.set(f.rec.file_name ?? '', { file_name: f.rec.file_name ?? '', sha256: f.rec.file_sha256 ?? '', url, at: now });
  }
  return { records: [...byFile.values()], info };
}

/** Files that are linked, exist on this machine, and have no kept address for their current content. */
export function needUpload(files: BodyFile[], kept: UploadRecord[] | undefined): BodyFile[] {
  return linkedFiles(files).filter(f => existsSync(f.abs) && !keptUrl(kept, f));
}
