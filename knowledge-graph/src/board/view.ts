/**
 * kg board view page (packet board-files): `readView` answers `GET /view?folder=&ref=&file=` with one page: a packet file, the
 * Epic (the bead's stored text) or a review record. Read only and daemon free, like the reader. The path of a packet file is
 * built here from a registered project folder, a known bead and a name from the project's template set (or one of the two
 * review names); nothing the address says is ever used as a path, so an unknown folder, bead or name reads no file and gets a
 * 404 page of one line. Every value on the page is escaped, and the server sends a policy that allows no script and no outside load.
 */
import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { splitBeadContent, withoutCloseNotes } from '../pr/bead.js';
import { epicText } from '../pr/render.js';
import { fileDeclaring } from '../pr/templates.js';
import { currentEpicRecord, currentRecord, type ReviewRecord, type ReviewFinding } from '../pr/agent-review.js';
import { escapeHtml, renderMarkdown } from './markdown.js';
import { fileLabel, offeredNames, readProject, readRegistryEntries } from './reader.js';

export interface ViewRequest { home?: string; folder: string; ref: string; file: string }
export interface ViewResult { status: 200 | 404; html: string }

const STYLE = 'body{font:15px/1.55 -apple-system,system-ui,sans-serif;max-width:60rem;margin:0 auto;padding:1.5rem;color:#1d1d1f;background:#fff}'
  + 'header{border-bottom:1px solid #d0d0d5;margin-bottom:1.2rem;padding-bottom:.6rem}header h1{font-size:1.25rem;margin:.1rem 0}'
  + '.meta{color:#5c5c66;font-size:.85rem;word-break:break-all}table{border-collapse:collapse;margin:.8rem 0}th,td{border:1px solid #c8c8d0;padding:.3rem .6rem;text-align:left;vertical-align:top}'
  + 'th{background:#f1f1f5}pre{background:#f4f4f8;padding:.7rem;overflow:auto;border-radius:4px}code{background:#f4f4f8;padding:0 .2rem;border-radius:3px}pre code{padding:0}'
  + '.finding{border:1px solid #d0d0d5;border-radius:6px;padding:.5rem .8rem;margin:.6rem 0}.sev{font-weight:600;text-transform:uppercase;font-size:.75rem}'
  + 'blockquote,.answer{border-left:3px solid #8a8af0;margin:.4rem 0;padding-left:.7rem}section{margin:1.2rem 0}@media (prefers-color-scheme:dark){body{background:#17171c;color:#e8e8ee}'
  + 'th{background:#26262e}th,td,header,.finding{border-color:#3a3a46}pre,code{background:#22222a}.meta{color:#a0a0ac}a{color:#8ab4ff}}';

const page = (title: string, head: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>${head}${body}</body></html>`;

const notFound = (line: string): ViewResult => ({ status: 404, html: page('Not found', '', `<p>not found: ${escapeHtml(line)}</p>`) });

const STATUS_WORD: Record<string, string> = { pass: 'passed', needs_review: 'needs review', fail: 'failed' };

function findingHtml(f: ReviewFinding): string {
  return `<div class="finding"><span class="sev">${escapeHtml(f.severity)}</span> <strong>${escapeHtml(f.title)}</strong>`
    + `<p><em>Evidence:</em> ${escapeHtml(f.evidence)}</p><p><em>Expected:</em> ${escapeHtml(f.expected)}</p><p><em>Actual:</em> ${escapeHtml(f.actual)}</p>`
    + (f.answer ? `<p class="answer">Answer: ${escapeHtml(f.answer)}</p>` : '') + '</div>';
}

function reviewBody(r: ReviewRecord | null): string {
  if (!r) return '<p>No review of this text on this machine.</p>';
  return `<p><strong>${escapeHtml(STATUS_WORD[r.status] ?? r.status)}</strong> &middot; finished ${escapeHtml(r.finished_at ?? '')} &middot; model ${escapeHtml(r.model ?? '')}</p>`
    + `<section><h2>Findings</h2>${r.findings.length ? r.findings.map(findingHtml).join('') : '<p>No findings.</p>'}</section>`
    + (r.text ? `<section><h2>Reviewer's answer</h2>${renderMarkdown(r.text)}</section>` : '')
    + (r.reviewed_text ? `<section><h2>Text the reviewer read</h2>${renderMarkdown(r.reviewed_text)}</section>` : '');
}

export function readView(o: ViewRequest): ViewResult {
  const entry = readRegistryEntries(o.home).entries.find(e => e.folder === o.folder);
  const read = entry ? readProject(entry.name, entry.folder, entry.id) : null;
  if (!entry || !read || !('state' in read)) return notFound('no such project');
  const s = read.state;
  const item = s.beads.get(o.ref) ?? null;
  const pkt = s.packets.get(o.ref) ?? null;
  if (!item && !pkt) return notFound('no such bead in this project');
  const names = offeredNames(s.set);
  const reviewNames = s.set ? ['epic-review', 'output-review'] : [];
  // the account is opened from an approval panel only, so it is not in `offeredNames` (the bead panel would list it)
  const account = s.set?.set.account ? [s.set.set.account] : [];
  if (![names.epic, ...names.packetFiles, ...account, ...reviewNames].includes(o.file)) return notFound('no such file in this packet');

  const split = item ? splitBeadContent(withoutCloseNotes(item.content)) : null;
  const title = (split?.title || item?.summary || pkt?.title || '').trim() || o.ref;
  const syncDir = join(o.folder, '.knowledge-graph', 'sync');
  const reviewsDir = join(o.folder, '.knowledge-graph', 'state', 'reviews');
  const header = (label: string, from: string): string =>
    `<header><div class="meta">${escapeHtml(entry.name)}</div><h1>${escapeHtml(o.ref)}: ${escapeHtml(title)}</h1><div><strong>${escapeHtml(label)}</strong></div><div class="meta">Read from ${escapeHtml(from)}</div></header>`;
  const roles = s.set?.roles[s.set.set.bead];
  const epicTextOfBead = (): string => (roles && split ? epicText(roles, split.title, split.description) : `${split?.title ?? ''}\n\n${split?.description ?? ''}`);

  if (o.file === names.epic) {
    if (!split) return notFound(`${fileLabel(o.file)} is not written yet`);
    return { status: 200, html: page(`${o.ref}: ${fileLabel(o.file)}`, header(fileLabel(o.file), `bead text in ${syncDir}`), renderMarkdown(epicTextOfBead())) };
  }
  if (o.file === 'epic-review') {
    const r = roles && split ? currentEpicRecord(s.kgDir, roles, split.title, split.description) : null;
    return { status: 200, html: page(`${o.ref}: Epic review`, header('Epic review', reviewsDir), reviewBody(r)) };
  }
  if (!pkt) return notFound('the packet folder of this bead is not on this machine');
  if (o.file === 'output-review') {
    const outFile = s.set ? fileDeclaring(s.set, 'requirements') : null;
    let text: string | null = null;
    if (outFile) { try { text = readFileSync(join(pkt.dir, `${outFile}.md`), 'utf-8'); } catch { text = null; } }
    return { status: 200, html: page(`${o.ref}: Output contract review`, header('Output contract review', reviewsDir), reviewBody(text === null ? null : currentRecord(s.kgDir, 'output', text))) };
  }
  const path = join(pkt.dir, `${o.file}.md`);
  if (dirname(path) !== pkt.dir || !existsSync(path)) return notFound(`${fileLabel(o.file)} is not written yet`);
  let text: string;
  try { text = readFileSync(path, 'utf-8'); } catch { return notFound(`${fileLabel(o.file)} is not written yet`); }
  return { status: 200, html: page(`${o.ref}: ${fileLabel(o.file)}`, header(fileLabel(o.file), pkt.dir), renderMarkdown(text)) };
}
