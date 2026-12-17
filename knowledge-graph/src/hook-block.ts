// ============================================================
// One shape for everything a KG hook injects (knowle-qkylt3j).
//
//   <kg hook="NAME">
//   Label: first item
//     further item
//       an item's extra lines, indented two spaces more
//   </kg>
//
// Labels come from a fixed list and print in that order, once each. No markdown heading, bold, emoji or
// blank line is written here. A block with no item is the empty string, so a hook with nothing to say
// prints nothing. Text that comes from outside (a goal, a hand-over note, a bead title) may hold
// `</kg>`: it is written as `</ kg>` so the block can never end early.
// ============================================================

export const HOOK_LABELS = [
  'Goal', 'Rules', 'Check', 'Focus', 'Next', 'Tasks', 'Plans', 'Decisions', 'Knowledge',
  'Promises', 'Packet', 'Approvals', 'Approval', 'Step', 'Files', 'Module', 'Push', 'Hits', 'Session',
] as const;
export type HookLabel = (typeof HOOK_LABELS)[number];
export type HookItem = [HookLabel, string];

/** Make injected text safe for the block: no early `</kg>` and no block-looking `<kg`. */
export function blockSafe(text: string): string {
  return text.replace(/<\/kg>/gi, '</ kg>').replace(/<kg/gi, '< kg');
}

/** Cut `text` to at most `max` characters (code points), ending in `…` when cut. */
export function cutChars(text: string, max: number): string {
  const cps = Array.from(text);
  return cps.length <= max ? text : `${cps.slice(0, Math.max(0, max - 1)).join('')}…`;
}

/** Cut `text` to at most `maxBytes` UTF-8 bytes without splitting a character, ending in `…` when cut. */
export function cutBytes(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, 'utf-8') <= maxBytes) return text;
  const room = maxBytes - Buffer.byteLength('…', 'utf-8');
  let out = '';
  let used = 0;
  for (const ch of text) {
    const b = Buffer.byteLength(ch, 'utf-8');
    if (used + b > room) break;
    out += ch;
    used += b;
  }
  return `${out.trimEnd()}…`;
}

/** An item that must stay one line: line breaks become spaces. */
export function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

function cleanItem(text: string): string[] {
  return blockSafe(text)
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== '')
    .map((l, i) => (i === 0 ? l.trimStart() : l));
}

/**
 * Build the block. `items` may come in any order; labels print in HOOK_LABELS order, items of one label
 * in the order given. Returns '' when no item holds text.
 */
export function hookBlock(name: string, items: HookItem[]): string {
  const by = new Map<HookLabel, string[][]>();
  for (const [label, text] of items) {
    const lines = cleanItem(text ?? '');
    if (lines.length === 0) continue;
    const list = by.get(label) ?? [];
    list.push(lines);
    by.set(label, list);
  }
  const out: string[] = [];
  for (const label of HOOK_LABELS) {
    const list = by.get(label);
    if (!list) continue;
    list.forEach((lines, i) => {
      out.push(i === 0 ? `${label}: ${lines[0]}` : `  ${lines[0]}`);
      const pad = i === 0 ? '  ' : '    ';
      for (const extra of lines.slice(1)) out.push(`${pad}${extra}`);
    });
  }
  if (out.length === 0) return '';
  return [`<kg hook="${name}">`, ...out, '</kg>'].join('\n');
}

/** At most `max` characters; a longer text ends at its last whole word that fits, then "…" (white space and , ; : before it dropped); one word longer than max-1 is cut there. */
export function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  let head = text.slice(0, max - 1);
  if (!/\s/.test(text[max - 1])) {
    const ws = head.search(/\s\S*$/);
    if (ws > 0) head = head.slice(0, ws);
  }
  return head.replace(/[\s,;:]+$/, '') + '…';
}
