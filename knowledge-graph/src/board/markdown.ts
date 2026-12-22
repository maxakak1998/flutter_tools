/**
 * kg board markdown renderer (packet board-files): turns the text of a packet file or a review into HTML for the `/view`
 * page. Every piece of text is escaped (`& < > " '`) before any tag is added, and every tag and attribute is written by
 * this file, never taken from the text, so a slip in a rule cannot run code (the page also carries a policy with no script).
 * Supported: ATX headings, fenced code, pipe tables, flat bullet and numbered lists, paragraphs, and inline code, bold and
 * `http(s)` links. Raw HTML, images and every other form stay as escaped text. A markdown library is not used: it passes raw
 * HTML through by default and adds a dependency.
 */

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, c => ESCAPES[c]);

// code span | bold | link that is not an image (a leading `!` keeps the whole form as text)
const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|(?<!!)\[([^\]]+)\]\(([^)\s]+)\)/g;

function inline(raw: string): string {
  let out = '';
  let last = 0;
  for (const m of raw.matchAll(INLINE)) {
    const at = m.index ?? 0;
    out += escapeHtml(raw.slice(last, at));
    last = at + m[0].length;
    if (m[1] !== undefined) out += `<code>${escapeHtml(m[1])}</code>`;
    else if (m[2] !== undefined) out += `<strong>${inline(m[2])}</strong>`;
    else if (/^https?:\/\//i.test(m[4])) out += `<a href="${escapeHtml(m[4])}" rel="noopener noreferrer" target="_blank">${escapeHtml(m[3])}</a>`;
    else out += escapeHtml(m[0]);
  }
  return out + escapeHtml(raw.slice(last));
}

const FENCE = /^\s*```/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*]\s+(.*)$/;
const NUMBERED = /^\s*\d+\.\s+(.*)$/;
const TABLE_ROW = /^\s*\|/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const cells = (line: string): string[] =>
  line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));

const startsBlock = (line: string, next: string | undefined): boolean =>
  line.trim() === '' || FENCE.test(line) || HEADING.test(line) || BULLET.test(line) || NUMBERED.test(line)
  || (TABLE_ROW.test(line) && next !== undefined && next.includes('|') && TABLE_RULE.test(next));

export function renderMarkdown(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') { i++; continue; }
    if (FENCE.test(line)) {
      const body: string[] = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) body.push(lines[i]);
      i++; // the closing fence; past the end when the fence is never closed
      out.push(`<pre><code>${escapeHtml(body.join('\n'))}\n</code></pre>`);
      continue;
    }
    const h = HEADING.exec(line);
    if (h) { out.push(`<h${h[1].length}>${inline(h[2].trim())}</h${h[1].length}>`); i++; continue; }
    if (TABLE_ROW.test(line) && i + 1 < lines.length && lines[i + 1].includes('|') && TABLE_RULE.test(lines[i + 1])) {
      const head = cells(line).map(c => `<th>${inline(c)}</th>`).join('');
      const rows: string[] = [];
      for (i += 2; i < lines.length && TABLE_ROW.test(lines[i]); i++) rows.push(`<tr>${cells(lines[i]).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`);
      out.push(`<table><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table>`);
      continue;
    }
    const kind = BULLET.test(line) ? 'ul' : NUMBERED.test(line) ? 'ol' : null;
    if (kind) {
      const re = kind === 'ul' ? BULLET : NUMBERED;
      const items: string[] = [];
      for (; i < lines.length && re.test(lines[i]); i++) items.push(`<li>${inline(re.exec(lines[i])![1])}</li>`);
      out.push(`<${kind}>${items.join('')}</${kind}>`);
      continue;
    }
    const para: string[] = [line];
    for (i++; i < lines.length && !startsBlock(lines[i], lines[i + 1]); i++) para.push(lines[i]);
    out.push(`<p>${para.map(inline).join('\n')}</p>`);
  }
  return out.join('\n');
}
