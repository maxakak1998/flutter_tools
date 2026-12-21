/**
 * The neutral half of a gate hook (spec 1B, 9.4): split a shell command line into the segments a
 * hook judges. Knows no PR concept: the trigger words live in hook-commands.ts, the rules in gate.ts.
 * A shell is not parsed in full: no $(...), no aliases, no variables (spec 9.4 "known holes").
 */

export interface Segment {
  /** Words after quote removal; leading NAME=value words are moved to `env`. */
  words: string[];
  env: Record<string, string>;
  /** What joins this segment to the one before it: `&&`, `||`, `;`, `|`, `&`; '' for the first segment and after a line end. */
  sep: string;
}

/**
 * Split at `&&`, `||`, `;`, `|`, `&` and line ends, outside quotes and outside heredoc bodies;
 * drop redirections (`2>&1`, `> f`, `<f`), and drop a shell comment (an unquoted `#` that starts a word, to the line end).
 * A heredoc body is text, never a command.
 */
export function splitSegments(cmd: string): Segment[] {
  const segs: Segment[] = [];
  let words: string[] = [];
  let cur = '';
  let inWord = false;
  let dropNext = false;
  let nextSep = '';
  const heredocs: { tag: string; strip: boolean }[] = [];
  let i = 0;
  const flushWord = (): void => {
    if (!inWord) return;
    if (dropNext) dropNext = false; else words.push(cur);
    cur = ''; inWord = false;
  };
  const flushSeg = (): void => {
    flushWord();
    const env: Record<string, string> = {};
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
      const w = words.shift() as string;
      const eq = w.indexOf('=');
      env[w.slice(0, eq)] = w.slice(eq + 1);
    }
    if (words.length || Object.keys(env).length) { segs.push({ words, env, sep: nextSep }); nextSep = ''; }
    words = [];
  };
  const skipHeredocBodies = (): void => {
    while (heredocs.length) {
      const h = heredocs.shift() as { tag: string; strip: boolean };
      while (i < cmd.length) {
        const nl = cmd.indexOf('\n', i);
        const line = cmd.slice(i, nl === -1 ? cmd.length : nl);
        i = nl === -1 ? cmd.length : nl + 1;
        if ((h.strip ? line.replace(/^\t+/, '') : line) === h.tag) break;
      }
    }
  };
  while (i < cmd.length) {
    const c = cmd[i];
    if (c === '\\' && i + 1 < cmd.length) {
      if (cmd[i + 1] !== '\n') { cur += cmd[i + 1]; inWord = true; }
      i += 2; continue;
    }
    if (c === "'") {
      const j = cmd.indexOf("'", i + 1);
      const end = j === -1 ? cmd.length : j;
      cur += cmd.slice(i + 1, end); inWord = true; i = end + 1; continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < cmd.length && cmd[j] !== '"') {
        if (cmd[j] === '\\' && j + 1 < cmd.length) { cur += cmd[j + 1]; j += 2; continue; }
        cur += cmd[j]; j++;
      }
      inWord = true; i = j + 1; continue;
    }
    // a word that starts with an unquoted # begins a shell comment: it runs to the end of the line and is never a command or an argument
    if (c === '#' && !inWord) { while (i < cmd.length && cmd[i] !== '\n') i++; continue; }
    if (c === '\n') { flushSeg(); i++; skipHeredocBodies(); continue; } // a line end keeps a pending `&&` (the shell continues the line)
    if (c === '<' && cmd[i + 1] === '<' && cmd[i + 2] !== '<') {
      flushWord();
      let j = i + 2;
      let strip = false;
      if (cmd[j] === '-') { strip = true; j++; }
      while (cmd[j] === ' ' || cmd[j] === '\t') j++;
      let tag = '';
      const q = cmd[j];
      if (q === "'" || q === '"') { const k = cmd.indexOf(q, j + 1); tag = cmd.slice(j + 1, k === -1 ? cmd.length : k); j = k === -1 ? cmd.length : k + 1; }
      else while (j < cmd.length && /[A-Za-z0-9_.-]/.test(cmd[j])) { tag += cmd[j]; j++; }
      if (tag) heredocs.push({ tag, strip });
      i = j; continue;
    }
    if (c === '>' || c === '<' || (c === '&' && cmd[i + 1] === '>')) {
      if (inWord && /^\d+$/.test(cur)) { cur = ''; inWord = false; } else flushWord();
      i += c === '&' ? 2 : 1;
      if (cmd[i] === '>') i++;
      if (cmd[i] === '&') { i++; while (/[0-9-]/.test(cmd[i] ?? '')) i++; continue; }
      dropNext = true; continue;
    }
    if (c === ';' || c === '&' || c === '|') { flushSeg(); const n = cmd[i + 1] === c ? 2 : 1; nextSep = cmd.slice(i, i + n); i += n; continue; }
    if (c === ' ' || c === '\t') { flushWord(); i++; continue; }
    cur += c; inWord = true; i++;
  }
  flushSeg();
  return segs;
}
