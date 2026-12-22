/** Stub: the whole text, escaped, in one `<pre>` (replaced by the real renderer in the next commit). */
export function renderMarkdown(text: string): string {
  return `<pre>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>`;
}
