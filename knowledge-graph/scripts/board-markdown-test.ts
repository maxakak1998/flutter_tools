#!/usr/bin/env npx tsx
/**
 * kg board markdown renderer (packet board-files, R-8, E-6): `renderMarkdown` turns a packet file into HTML whose tags
 * and attributes never come from the text. Usage: npx tsx scripts/board-markdown-test.ts
 */
import { renderMarkdown } from '../src/board/markdown.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const has = (html: string, re: RegExp, name: string): void => assert(re.test(html), name, html.slice(0, 400));

console.error('R-8 formatting');
{
  has(renderMarkdown('# One\n## Two\n###### Six'), /<h1>One<\/h1>\s*<h2>Two<\/h2>\s*<h6>Six<\/h6>/, 'headings h1 to h6');
  has(renderMarkdown('first line\nsecond line\n\nnext para'), /<p>first line\s+second line<\/p>\s*<p>next para<\/p>/, 'paragraphs split on a blank line');
  has(renderMarkdown('- a\n* b\n- c'), /<ul>\s*<li>a<\/li>\s*<li>b<\/li>\s*<li>c<\/li>\s*<\/ul>/, 'bullet list');
  has(renderMarkdown('1. x\n2. y'), /<ol>\s*<li>x<\/li>\s*<li>y<\/li>\s*<\/ol>/, 'numbered list');
  has(renderMarkdown('| H1 | H2 |\n|---|---|\n| a | b |\n| c | d |'), /<table>[\s\S]*<th>H1<\/th>\s*<th>H2<\/th>[\s\S]*<td>a<\/td>\s*<td>b<\/td>[\s\S]*<td>c<\/td>\s*<td>d<\/td>/, 'pipe table');
  has(renderMarkdown('```ts\nconst a = 1 < 2;\n# not a heading\n```'), /<pre><code>const a = 1 &lt; 2;\n# not a heading\n<\/code><\/pre>/, 'fenced code: content escaped, not parsed');
  has(renderMarkdown('use `a<b` here'), /<code>a&lt;b<\/code>/, 'inline code escaped');
  has(renderMarkdown('a **bold** word'), /<strong>bold<\/strong>/, 'bold');
  has(renderMarkdown('[site](https://example.com/x?a=1&b=2)'), /<a href="https:\/\/example\.com\/x\?a=1&amp;b=2" rel="noopener noreferrer" target="_blank">site<\/a>/, 'https link');
  has(renderMarkdown('[site](http://example.com)'), /<a href="http:\/\/example\.com"/, 'http link');
  has(renderMarkdown('**bold with `code` inside**'), /<strong>bold with <code>code<\/code> inside<\/strong>/, 'code inside bold');
}

console.error('R-8 hostile input');
{
  const inputs = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '[a"b](https://e.com/"onmouseover="alert(1))',
    '[x](javascript:alert(1))',
    '![img](https://e.com/a.png)',
    '| <b>h</b> |\n|---|\n| <i onclick=x>c</i> |',
    '# <script>x</script>',
    '- <img src=x onerror=y>',
    '`<script>`',
    '```\n<script>alert(1)</script>\n```',
  ];
  for (const t of inputs) {
    const html = renderMarkdown(t);
    assert(!/<script/i.test(html), `no script tag: ${t.slice(0, 30).replace(/\n/g, ' ')}`, html);
    assert(!/<[a-z][^>]*\ssrc=/i.test(html), `no tag with src: ${t.slice(0, 30).replace(/\n/g, ' ')}`, html);
    assert(!/<[a-z][^>]*\son[a-z]+=/i.test(html), `no event attribute: ${t.slice(0, 30).replace(/\n/g, ' ')}`, html);
    const hrefs = [...html.matchAll(/<a\s[^>]*href="([^"]*)"/g)].map(m => m[1]);
    assert(hrefs.every(h => /^https?:\/\//.test(h)), `every href is http(s): ${t.slice(0, 30).replace(/\n/g, ' ')}`, hrefs.join('|'));
  }
  has(renderMarkdown('<script>alert(1)</script>'), /&lt;script&gt;alert\(1\)&lt;\/script&gt;/, 'a script tag reads as text');
  has(renderMarkdown('[x](javascript:alert(1))'), /\[x\]\(javascript:alert\(1\)\)/, 'a javascript link stays as text');
  assert(!/<a\s/.test(renderMarkdown('[x](javascript:alert(1))')), 'a javascript link has no anchor');
  const q = renderMarkdown('[a"b](https://e.com/"onmouseover="alert(1))');
  assert(!/"onmouseover=/.test(q) && !/<a[^>]*\sonmouseover/.test(q), 'a quote in a link cannot open an attribute', q);
  has(renderMarkdown('say "hi" & \'bye\''), /&quot;hi&quot; &amp; &#39;bye&#39;/, 'five characters escaped in text');
}

console.error('E-6 edge shapes');
{
  const crlf = renderMarkdown('# Title\r\n\r\n- a\r\n- b\r\n\r\n| H1 | H2 |\r\n|---|---|\r\n| 1 | 2 |\r\n');
  assert(!/\r/.test(crlf) && /<h1>Title<\/h1>/.test(crlf) && /<li>a<\/li>/.test(crlf) && /<td>2<\/td>/.test(crlf), 'Windows line ends render like Unix ones', crlf);
  const short = renderMarkdown('| A | B | C |\n|---|---|---|\n| 1 | 2 |');
  assert(/<td>1<\/td>\s*<td>2<\/td>/.test(short) && (short.match(/<th>/g) ?? []).length === 3, 'a row with fewer cells than its header keeps its text', short);
  const open = renderMarkdown('before\n```\ncode line 1\ncode line 2 <b>');
  assert(/<pre><code>code line 1\ncode line 2 &lt;b&gt;\n?<\/code><\/pre>/.test(open), 'an unclosed fence runs to the end of the file', open);
  const pipe = renderMarkdown('| a \\| b | c |\n|---|---|\n| 1 | 2 |');
  assert(/<th>a \| b<\/th>/.test(pipe) || /<th>a \\\| b<\/th>/.test(pipe), 'an escaped pipe stays inside its cell', pipe);
  assert(renderMarkdown('') === '', 'empty text gives empty output');
}

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
