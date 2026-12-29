/**
 * The neutral half of a gate hook (spec 1B, 9.4): split a shell command line into the segments a
 * hook judges. Knows no PR concept: the trigger words live in hook-commands.ts, the rules in gate.ts.
 * A shell is not parsed in full. Command substitutions ($(...), backticks, <(...) and >(...)) are read: the inner text
 * goes to `Segment.subs` and the hook judges it as a command line of its own. Holes that stay (spec 9.4 "known holes"):
 * a substitution inside an unquoted heredoc body, variables, commands built from text at run time, aliases, shell functions.
 */

export interface Segment {
  /** Words after quote removal; leading NAME=value words are moved to `env`. */
  words: string[];
  env: Record<string, string>;
  /** What joins this segment to the one before it: `&&`, `||`, `;`, `|`, `&`; '' for the first segment and after a line end. */
  sep: string;
  /** The inner text of each command substitution met in this segment, in order; the outer words keep the raw text. */
  subs: string[];
  /** Unquoted `(` met before the segment's first word, and unquoted `)` met after its words: the shell's brackets, in order of reading. */
  opens: number;
  closes: number;
}

/** Index of the first unescaped backtick at or after `from`, or -1. */
function backtickEnd(s: string, from: number): number {
  for (let j = from; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === '`') return j;
  }
  return -1;
}

/** Index of the quote that closes a `$'...'` piece whose text starts at `from` (a backslash takes the next character with it), or the length of `s`. */
function ansiEnd(s: string, from: number): number {
  let j = from;
  while (j < s.length && s[j] !== "'") j += s[j] === '\\' ? 2 : 1;
  return Math.min(j, s.length);
}

/** The length of a run of `$` at `i` that stands directly before a `'`, else 0. Read in pairs from the left: odd = the last opens `$'...'`. */
function dollarsBeforeQuote(s: string, i: number): number {
  let j = i;
  while (s[j] === '$') j++;
  return s[j] === "'" ? j - i : 0;
}

/** End of a double-quoted run that starts after its opening mark (index just past the closing mark), or -1. */
function dqEnd(s: string, from: number, skip: boolean): number {
  let j = from;
  while (j < s.length) {
    const c = s[j];
    if (c === '\\') { j += 2; continue; }
    if (c === '"') return j + 1;
    if (c === '$' && s[j + 1] === '(' && s[j + 2] !== '(') { const r = parenEnd(s, j + 2, skip); if (r === -1) return -1; j = r + 1; continue; }
    if (c === '`') { const k = backtickEnd(s, j + 1); if (k === -1) return -1; j = k + 1; continue; }
    j++;
  }
  return -1;
}

/**
 * The text opened by the `<<` at `i`: the end mark is the word behind it, read as the shell reads a word (quotes and the
 * backslashes the shell removes left out). `body` is null when no word stands there; `end` is the index past the word.
 */
function hereDoc(s: string, i: number): { body: { tag: string; strip: boolean } | null; end: number } {
  let j = i + 2;
  const strip = s[j] === '-';
  if (strip) j++;
  while (s[j] === ' ' || s[j] === '\t' || s.startsWith('\\\n', j)) j += s[j] === '\\' ? 2 : 1;
  const start = j;
  let tag = '';
  while (j < s.length && !' \t\n;&|<>()'.includes(s[j])) {
    const c = s[j];
    if (c === '\\') { if (s[j + 1] !== '\n') tag += s[j + 1] ?? ''; j += 2; continue; }
    if (c === '$' && s[j + 1] === '"') { j++; continue; }
    if (c === '$' && s[j + 1] === "'") { const e = ansiEnd(s, j + 2); tag += s.slice(j + 2, e); j = e + 1; continue; }
    if (c === "'") { const k = s.indexOf("'", j + 1); const e = k === -1 ? s.length : k; tag += s.slice(j + 1, e); j = e + 1; continue; }
    if (c === '"') {
      for (j++; j < s.length && s[j] !== '"'; j++) {
        if (s[j] === '\\' && j + 1 < s.length && '$`"\\\n'.includes(s[j + 1])) { if (s[++j] === '\n') continue; }
        tag += s[j];
      }
      j++; continue;
    }
    tag += c; j++;
  }
  return { body: j > start ? { tag, strip } : null, end: j };
}

/** Index past the `))` that closes the arithmetic opened by the `((` at `i`, or -1 when these are two plain brackets. */
function arithEnd(s: string, i: number): number {
  let depth = 0;
  for (let j = i + 2; j < s.length; j++) {
    if (s[j] === '(') depth++;
    else if (s[j] === ')') {
      if (depth === 0) return s[j + 1] === ')' ? j + 2 : -1;
      depth--;
    }
  }
  return -1;
}

/**
 * Index past the end line of a text that starts at `from`. When no line is the end mark it is `from`: nothing is skipped and
 * the lines are read as commands. This stands in for a reader of each form of arithmetic and of each rare end mark.
 * With `bracket` (inside `$(...)`) a line that is the end mark with `)` directly behind it ends the text too: the index is that `)`.
 */
function textEnd(s: string, from: number, h: { tag: string; strip: boolean }, bracket = false): number {
  let j = from;
  while (j < s.length) {
    const nl = s.indexOf('\n', j);
    const line = s.slice(j, nl === -1 ? s.length : nl);
    j = nl === -1 ? s.length : nl + 1;
    const text = h.strip ? line.replace(/^\t+/, '') : line;
    if (text === h.tag) return j;
    if (bracket && text.startsWith(h.tag + ')')) return nl === -1 ? s.length - text.length + h.tag.length : nl - text.length + h.tag.length;
  }
  return from;
}

/**
 * Index of the `)` that closes a substitution whose text starts at `from`, or -1. When none is found with the heredoc bodies
 * skipped, it reads once more and skips no text: a `<<` in a comment, or an end mark standing by chance further on, hides nothing.
 */
function parenEnd(s: string, from: number, skip = true): number {
  const end = bracketEnd(s, from, skip);
  return end === -1 && skip ? bracketEnd(s, from, false) : end;
}

/** One read for `parenEnd`: skips quotes, escapes, nested brackets and, with `skip`, heredoc bodies. */
function bracketEnd(s: string, from: number, skip: boolean): number {
  let depth = 1;
  let j = from;
  const bodies: { tag: string; strip: boolean }[] = [];
  let noText = 0; // up to here (arithmetic, a comment) `<<` opens no text
  let braces = 0; // open `${`: a `#` in there starts no comment
  let wordStart = from; // where a word surely starts: first, or behind a blank, line end or `; & | (` that this loop took as itself
  while (j < s.length) {
    const c = s[j];
    if (c === '\\') { j += 2; continue; }
    if (c === '$') {
      const n = dollarsBeforeQuote(s, j);
      if (n % 2) { const k = ansiEnd(s, j + n + 1); if (k === s.length) return -1; j = k + 1; continue; }
      if (n) { j += n; continue; }
      if (s[j + 1] === '{') { braces++; j += 2; continue; }
    }
    if (c === '}' && braces) braces--;
    if (c === '#' && !braces && j === wordStart) { const nl = s.indexOf('\n', j); noText = Math.max(noText, nl === -1 ? s.length : nl); }
    if (c === '$' && s[j + 1] === '(' && s[j + 2] !== '(') { const k = parenEnd(s, j + 2, skip); if (k === -1) return -1; j = k + 1; continue; }
    if (c === "'") { const k = s.indexOf("'", j + 1); if (k === -1) return -1; j = k + 1; continue; }
    if (c === '"') { const k = dqEnd(s, j + 1, skip); if (k === -1) return -1; j = k; continue; }
    if (c === '`') { const k = backtickEnd(s, j + 1); if (k === -1) return -1; j = k + 1; continue; }
    if (c === '(' && s[j + 1] === '(') noText = Math.max(noText, arithEnd(s, j));
    if (s.startsWith('<<<', j)) { j += 3; continue; }
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return j; }
    else if (c === '<' && s[j + 1] === '<' && j >= noText) {
      const h = hereDoc(s, j);
      if (h.body && skip) bodies.push(h.body);
      j = h.end; continue;
    } else if (c === '\n') {
      j++;
      while (bodies.length) j = textEnd(s, j, bodies.shift() as { tag: string; strip: boolean }, true);
      wordStart = j;
      continue;
    }
    if (' \t;&|('.includes(c)) wordStart = j + 1;
    j++;
  }
  return -1;
}

/** A substitution that starts at `i` (`$(`, a backtick, `<(` or `>(`): its raw text, its inner text and the index past it; null when there is none or it has no end. */
function readSub(s: string, i: number, kinds: { dollar: boolean; backtick: boolean; process: boolean }): { raw: string; inner: string; end: number } | null {
  const c = s[i];
  if (kinds.dollar && c === '$' && s[i + 1] === '(' && s[i + 2] !== '(') {
    const e = parenEnd(s, i + 2);
    return e === -1 ? null : { raw: s.slice(i, e + 1), inner: s.slice(i + 2, e), end: e + 1 };
  }
  if (kinds.process && (c === '<' || c === '>') && s[i + 1] === '(') {
    const e = parenEnd(s, i + 2);
    return e === -1 ? null : { raw: s.slice(i, e + 1), inner: s.slice(i + 2, e), end: e + 1 };
  }
  if (kinds.backtick && c === '`') {
    const e = backtickEnd(s, i + 1);
    return e === -1 ? null : { raw: s.slice(i, e + 1), inner: s.slice(i + 1, e).replace(/\\([`$\\])/g, '$1'), end: e + 1 };
  }
  return null;
}

/** The length of a sign at `i` that opens a substitution (`$(` not `$((`, a backtick, `<(`, `>(`), else 0. */
function subSign(s: string, i: number): number {
  if (s[i] === '`') return 1;
  return s[i + 1] === '(' && ((s[i] === '$' && s[i + 2] !== '(') || s[i] === '<' || s[i] === '>') ? 2 : 0;
}

/**
 * The lines of a text read one by one: a line that ends in a backslash keeps the next with it. A word that starts with `#` in
 * such a group may be a comment, which the shell does not join: the group is then read again from each later line on.
 */
function loneLines(text: string): string[] {
  const groups = text.match(/(?:\\[^]|[^\\\n])+/g) ?? [];
  return groups.flatMap(group => {
    if (!/(^|[\s;&|()])#/.test(group)) return [group];
    const lines = group.split('\n');
    return lines.map((_, k) => lines.slice(k).join('\n'));
  });
}

/** A quoted piece of a line read alone: it closes in the line and holds no sign that could end a command. */
const LONE_PIECE = /"((?:\\[^]|(?!\$\(|[<>]\()[^"\\;&|`\n])*)"|'((?:(?!\$\(|[<>]\()[^';&|`\n])*)'/y;

/** Words that may stand before a command and before its bracket: `if (git push); then` has a bracket at the start of its command. */
const LEADER_WORDS = ['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{'];

/**
 * Split at `&&`, `||`, `;`, `|`, `&` and line ends, outside quotes and outside heredoc bodies;
 * drop redirections (`2>&1`, `> f`, `<f`), and drop a shell comment (an unquoted `#` that starts a word, to the line end).
 * A heredoc body is text, never a command. A text without an end line cannot be told from commands: from its first line on each
 * line is read alone (`lone`). There only a quoted piece of `LONE_PIECE` counts, `#` starts no comment, `<<` is read like `<`,
 * and each of `; & | ( )` or a substitution not closed in the line ends the command.
 */
export function splitSegments(cmd: string, lone = false): Segment[] {
  const segs: Segment[] = [];
  let words: string[] = [];
  let cur = '';
  let inWord = false;
  let dropNext = false;
  let nextSep = '';
  let subs: string[] = [];
  let opens = 0;
  let closes = 0;
  let plain = 0; // `(` kept as text inside a word (`$((1+2))`, an unclosed `$(`, `f()`): its `)` is text too
  const heredocs: { tag: string; strip: boolean }[] = [];
  let arith = 0; // up to here `<<` is a shift
  let open = -1; // the first line behind a text without an end line
  let i = 0;
  const flushWord = (): void => {
    if (!inWord) return;
    if (dropNext) dropNext = false; else words.push(cur);
    cur = ''; inWord = false;
  };
  const flushSeg = (): void => {
    flushWord();
    if (lone) dropNext = false; // a redirection ends with its command
    const env: Record<string, string> = {};
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
      const w = words.shift() as string;
      const eq = w.indexOf('=');
      env[w.slice(0, eq)] = w.slice(eq + 1);
    }
    if (words.length || Object.keys(env).length || subs.length || opens || closes) { segs.push({ words, env, sep: nextSep, subs, opens, closes }); nextSep = ''; }
    words = []; subs = []; opens = 0; closes = 0; plain = 0;
  };
  const skipHeredocBodies = (): void => {
    while (heredocs.length) {
      const end = textEnd(cmd, i, heredocs.shift() as { tag: string; strip: boolean });
      if (end === i) { open = i; heredocs.length = 0; return; }
      i = end;
    }
  };
  while (i < cmd.length && open === -1) {
    const c = cmd[i];
    if (c === '\\' && i + 1 < cmd.length) {
      if (cmd[i + 1] !== '\n') { cur += cmd[i + 1]; inWord = true; }
      i += 2; continue;
    }
    if (lone && (c === '"' || c === "'")) { // any other quote is left out: it may close one of an earlier line
      LONE_PIECE.lastIndex = i;
      const m = LONE_PIECE.exec(cmd);
      if (m) { cur += m[1] ?? m[2]; inWord = true; }
      i += m ? m[0].length : 1; continue;
    }
    const dollars = !lone && c === '$' ? dollarsBeforeQuote(cmd, i) : 0;
    if (dollars % 2) {
      const end = ansiEnd(cmd, i + dollars + 1);
      cur += '$'.repeat(dollars) + cmd.slice(i + dollars + 1, end); inWord = true; i = end + 1; continue;
    }
    if (dollars) { cur += '$'.repeat(dollars); inWord = true; i += dollars; continue; } // the quote is read next: a plain one
    if (c === "'") {
      const j = cmd.indexOf("'", i + 1);
      const end = j === -1 ? cmd.length : j;
      cur += cmd.slice(i + 1, end); inWord = true; i = end + 1; continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < cmd.length && cmd[j] !== '"') {
        if (cmd[j] === '\\' && j + 1 < cmd.length) { cur += cmd[j + 1]; j += 2; continue; }
        const sub = readSub(cmd, j, { dollar: true, backtick: true, process: false });
        if (sub) { cur += sub.raw; subs.push(sub.inner); j = sub.end; continue; }
        cur += cmd[j]; j++;
      }
      inWord = true; i = j + 1; continue;
    }
    const sub = readSub(cmd, i, { dollar: true, backtick: true, process: true });
    if (sub) { cur += sub.raw; subs.push(sub.inner); inWord = true; i = sub.end; continue; }
    if (lone && subSign(cmd, i)) { flushSeg(); if (c !== '`') opens = 1; i += subSign(cmd, i); continue; } // left open in this line: a new command, in a bracket
    // a word that starts with an unquoted # begins a shell comment: it runs to the end of the line and is never a command or an argument
    if (c === '#' && !inWord && !lone) { while (i < cmd.length && cmd[i] !== '\n') i++; continue; }
    if (c === '\n') { flushSeg(); i++; skipHeredocBodies(); continue; } // a line end keeps a pending `&&` (the shell continues the line)
    if (c === '(' && cmd[i + 1] === '(') arith = Math.max(arith, arithEnd(cmd, i));
    if (c === '<' && cmd[i + 1] === '<' && cmd[i + 2] !== '<' && !lone) {
      if (i < arith) { cur += '<<'; inWord = true; i += 2; continue; }
      if (inWord && /^\d+$/.test(cur)) { cur = ''; inWord = false; } else flushWord(); // `0<<E`: the number belongs to the sign
      const h = hereDoc(cmd, i);
      if (h.body) heredocs.push(h.body);
      i = h.end; continue;
    }
    if (c === '>' || c === '<' || (c === '&' && cmd[i + 1] === '>')) {
      if (inWord && /^\d+$/.test(cur)) { cur = ''; inWord = false; } else flushWord();
      i += c === '&' ? 2 : cmd.startsWith('<<<', i) ? 3 : lone && cmd.startsWith('<<', i) ? 2 : 1; // `<<<` is one sign: the word behind it is input
      if (cmd[i] === '>') i++;
      if (cmd[i] === '&') { i++; while (/[0-9-]/.test(cmd[i] ?? '')) i++; continue; }
      dropNext = true; continue;
    }
    if (c === ';' || c === '&' || c === '|') { flushSeg(); const n = cmd[i + 1] === c ? 2 : 1; nextSep = cmd.slice(i, i + n); i += n; continue; }
    if (c === '(') {
      if (!inWord && words.every(w => LEADER_WORDS.includes(w))) { opens++; i++; continue; } // a bracket at the start of a command, also after `if`, `then`, `!` ...
      if (lone) { flushSeg(); i++; continue; }
      plain++; cur += c; inWord = true; i++; continue;
    }
    if (c === ')') {
      if (plain > 0) { plain--; cur += c; inWord = true; i++; continue; }
      flushWord(); closes++; i++; if (lone) flushSeg(); continue;
    }
    if (c === ' ' || c === '\t') { flushWord(); i++; continue; }
    cur += c; inWord = true; i++;
  }
  flushSeg();
  return open === -1 ? segs : [...segs, ...loneLines(cmd.slice(open)).flatMap(line => splitSegments(line, true))];
}
