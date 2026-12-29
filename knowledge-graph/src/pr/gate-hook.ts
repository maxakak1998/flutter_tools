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
function dqEnd(s: string, from: number): number {
  let j = from;
  while (j < s.length) {
    const c = s[j];
    if (c === '\\') { j += 2; continue; }
    if (c === '"') return j + 1;
    if (c === '$' && s[j + 1] === '(' && s[j + 2] !== '(') { const r = parenEnd(s, j + 2); if (r === -1) return -1; j = r + 1; continue; }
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

/** Thrown by `parenEnd`: kg cannot tell where a text in the substitution ends, so it cannot tell where the substitution ends. */
class NoEnd extends Error {}

/** Index of the `)` that closes a substitution whose text starts at `from`, or -1: skips quotes, escapes, nested brackets and texts. */
function parenEnd(s: string, from: number): number {
  let depth = 1;
  let j = from;
  const bodies: { tag: string; strip: boolean }[] = [];
  let texts = false; // a text was skipped, or waits for its line end: without a `)` it may have hidden it
  const none = (): number => { if (texts) throw new NoEnd(); return -1; };
  let noText = 0; // up to here (arithmetic, a comment) `<<` opens no text
  let braces = 0; // open `${`: a `#` in there starts no comment
  let wordStart = from; // where a word surely starts: first, or behind a blank, line end or `; & | (` that this loop took as itself
  while (j < s.length) {
    const c = s[j];
    if (c === '\\') { j += 2; continue; }
    if (c === '$') {
      const n = dollarsBeforeQuote(s, j);
      if (n % 2) { const k = ansiEnd(s, j + n + 1); if (k === s.length) return none(); j = k + 1; continue; }
      if (n) { j += n; continue; }
      if (s[j + 1] === '{') { braces++; j += 2; continue; }
    }
    if (c === '}' && braces) braces--;
    if (c === '#' && !braces && j === wordStart) { const nl = s.indexOf('\n', j); noText = Math.max(noText, nl === -1 ? s.length : nl); }
    if (c === '$' && s[j + 1] === '(' && s[j + 2] !== '(') { const k = parenEnd(s, j + 2); if (k === -1) return none(); j = k + 1; continue; }
    if (c === "'") { const k = s.indexOf("'", j + 1); if (k === -1) return none(); j = k + 1; continue; }
    if (c === '"') { const k = dqEnd(s, j + 1); if (k === -1) return none(); j = k; continue; }
    if (c === '`') { const k = backtickEnd(s, j + 1); if (k === -1) return none(); j = k + 1; continue; }
    if (c === '(' && s[j + 1] === '(') noText = Math.max(noText, arithEnd(s, j));
    if (s.startsWith('<<<', j)) { j += 3; continue; }
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return j; }
    else if (c === '<' && s[j + 1] === '<' && j >= noText) {
      const h = hereDoc(s, j);
      if (h.body) { bodies.push(h.body); texts = true; }
      j = h.end; continue;
    } else if (c === '\n') {
      j++;
      while (bodies.length) {
        const end = textEnd(s, j, bodies.shift() as { tag: string; strip: boolean }, true);
        if (end === j) throw new NoEnd();
        j = end;
      }
      wordStart = j;
      continue;
    }
    if (' \t;&|('.includes(c)) wordStart = j + 1;
    j++;
  }
  return none();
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

/**
 * The commands in a stretch kg cannot read: a text without an end line, or what holds one. Nothing there is told apart, no text,
 * quote, comment or join: each word git, gh or glab counts, wherever it stands, with the first word behind it (before the next of
 * the three) that names a push, a commit or a change. It gets the words up to the first sign the shell or a quote could mean.
 */
function anyCommands(stretch: string): Segment[] {
  const text = stretch.replace(/\\\n/g, ' ');
  const segs: Segment[] = [];
  const parts = text.split(/(?<![\w.-])(git|gh|glab)(?![\w.-])/);
  for (let k = 1; k < parts.length; k += 2) {
    const [tool, rest] = [parts[k], parts[k + 1]];
    const verb = tool === 'git' ? /(?<![\w./=-])(push|commit)(?![\w./=-])/
      : tool === 'gh' ? /(?<![\w./=-])(pr)(?![\w./=-])[^]*?(?<![\w./=-])(create|new|ready|merge)(?![\w./=-])/ : /(?<![\w./=-])(mr)(?![\w./=-])[^]*?(?<![\w./=-])(create|update|merge|accept)(?![\w./=-])/;
    const m = verb.exec(rest);
    const api = m || tool === 'git' ? null : /(?<![\w./=-])api(?![\w./=-])[^]*?([^\s"'`]*\/(?:pulls|merge_requests))(?![\w/-])/.exec(rest);
    const args = m ? (/^(?:(?!(?<=\s)(?:#|\d+[<>])|\$\()[^"'`;&|()<>\n])*/.exec(rest.slice(m.index + m[0].length)) as RegExpExecArray)[0] : '';
    // plain options in front of the pair (`-C dir`, `-R o/r`) stay with it; anything else there is left out
    const between = m ? rest.slice(0, m.index + m[0].length - m[m.length - 1].length).replace(/(?<=\s)(pr|mr)(?=\s)/, '') : '';
    const options = /["'`;&|()<>\n$]/.test(between) || !(tool === 'git' ? /^(\s+(-[Cc]\s+\S+|-\S+))*\s*$/ : /^(\s+(-R|--repo|--hostname)\s+\S+|\s+-\S+)*\s*$/).test(between) ? [] : between.split(/\s+/).filter(Boolean);
    const words = m ? [tool, ...(tool === 'git' ? [...options, m[1]] : [...m.slice(1), ...options]), ...args.split(/\s+/).filter(Boolean)] : api && /POST|(?<![\w-])(-f|-F|--field|--raw-field)/.test(rest) ? [tool, 'api', api[1], '-X', 'POST'] : null;
    if (words) segs.push({ words, env: {}, sep: ';', subs: [], opens: 0, closes: 0 });
  }
  return segs;
}

/** Words that may stand before a command and before its bracket: `if (git push); then` has a bracket at the start of its command. */
const LEADER_WORDS = ['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{'];

/**
 * Split at `&&`, `||`, `;`, `|`, `&` and line ends, outside quotes and outside heredoc bodies;
 * drop redirections (`2>&1`, `> f`, `<f`), and drop a shell comment (an unquoted `#` that starts a word, to the line end).
 * A heredoc body is text, never a command. From a text without an end line on, `anyCommands` reads the rest.
 */
export function splitSegments(cmd: string): Segment[] {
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
  const heredocs: { tag: string; strip: boolean; start: number; kept: number }[] = [];
  let arith = 0; // up to here `<<` is a shift
  let unread = null as string | null; // the rest, from the command on that holds a text without an end line
  let start = 0; // where the command that is read now begins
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
    if (words.length || Object.keys(env).length || subs.length || opens || closes) { segs.push({ words, env, sep: nextSep, subs, opens, closes }); nextSep = ''; }
    words = []; subs = []; opens = 0; closes = 0; plain = 0; start = i;
  };
  /** kg cannot read on: the command that begins at `from` and all behind it go to the word search. */
  const giveUp = (from: number, kept: number): void => { unread = cmd.slice(from); segs.length = kept; words = []; subs = []; opens = 0; closes = 0; cur = ''; inWord = false; };
  const skipHeredocBodies = (): void => {
    while (heredocs.length) {
      const end = textEnd(cmd, i, heredocs[0]);
      if (end === i) { giveUp(heredocs[0].start, heredocs[0].kept); return; }
      heredocs.shift();
      i = end;
    }
  };
  /** `readSub`; when kg cannot tell where the substitution ends it gives up (`unread` is set) and this is null. */
  const subAt = (at: number, process: boolean): ReturnType<typeof readSub> => {
    try { return readSub(cmd, at, { dollar: true, backtick: true, process }); }
    catch (e) { if (!(e instanceof NoEnd)) throw e; giveUp(start, segs.length); return null; }
  };
  while (i < cmd.length && unread === null) {
    const c = cmd[i];
    if (c === '\\' && i + 1 < cmd.length) {
      if (cmd[i + 1] !== '\n') { cur += cmd[i + 1]; inWord = true; }
      i += 2; continue;
    }
    const dollars = c === '$' ? dollarsBeforeQuote(cmd, i) : 0;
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
        const sub = subAt(j, false);
        if (sub) { cur += sub.raw; subs.push(sub.inner); j = sub.end; continue; }
        if (unread !== null) break;
        cur += cmd[j]; j++;
      }
      if (unread !== null) break;
      inWord = true; i = j + 1; continue;
    }
    const sub = subAt(i, true);
    if (unread !== null) break;
    if (sub) { cur += sub.raw; subs.push(sub.inner); inWord = true; i = sub.end; continue; }
    // a word that starts with an unquoted # begins a shell comment: it runs to the end of the line and is never a command or an argument
    if (c === '#' && !inWord) { while (i < cmd.length && cmd[i] !== '\n') i++; continue; }
    if (c === '\n') { flushSeg(); i++; skipHeredocBodies(); continue; } // a line end keeps a pending `&&` (the shell continues the line)
    if (c === '(' && cmd[i + 1] === '(') arith = Math.max(arith, arithEnd(cmd, i));
    if (c === '<' && cmd[i + 1] === '<' && cmd[i + 2] !== '<') {
      if (i < arith) { cur += '<<'; inWord = true; i += 2; continue; }
      if (inWord && /^\d+$/.test(cur)) { cur = ''; inWord = false; } else flushWord(); // `0<<E`: the number belongs to the sign
      const h = hereDoc(cmd, i);
      if (h.body) heredocs.push({ ...h.body, start, kept: segs.length });
      i = h.end; continue;
    }
    if (c === '>' || c === '<' || (c === '&' && cmd[i + 1] === '>')) {
      if (inWord && /^\d+$/.test(cur)) { cur = ''; inWord = false; } else flushWord();
      i += c === '&' ? 2 : cmd.startsWith('<<<', i) ? 3 : 1; // `<<<` is one sign: the word behind it is input
      if (cmd[i] === '>') i++;
      if (cmd[i] === '&') { i++; while (/[0-9-]/.test(cmd[i] ?? '')) i++; continue; }
      dropNext = true; continue;
    }
    if (c === ';' || c === '&' || c === '|') { flushSeg(); const n = cmd[i + 1] === c ? 2 : 1; nextSep = cmd.slice(i, i + n); i += n; continue; }
    if (c === '(') {
      if (!inWord && words.every(w => LEADER_WORDS.includes(w))) { opens++; i++; continue; } // a bracket at the start of a command, also after `if`, `then`, `!` ...
      plain++; cur += c; inWord = true; i++; continue;
    }
    if (c === ')') {
      if (plain > 0) { plain--; cur += c; inWord = true; i++; continue; }
      flushWord(); closes++; i++; continue;
    }
    if (c === ' ' || c === '\t') { flushWord(); i++; continue; }
    cur += c; inWord = true; i++;
  }
  if (unread === null && heredocs.length) { flushSeg(); skipHeredocBodies(); } // `<<` in the last line
  flushSeg();
  return unread === null ? segs : [...segs, ...anyCommands(unread)];
}
