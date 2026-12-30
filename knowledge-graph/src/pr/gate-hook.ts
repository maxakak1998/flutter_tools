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

/** A run of `$` at `i` that stands directly before a `{`, else null. Read in pairs from the left: an odd run opens `${`, an even one is followed by a plain `{`. */
function dollarsBeforeBrace(s: string, i: number): { end: number; opens: boolean } | null {
  let j = i;
  while (s[j] === '$') j++;
  return j > i && s[j] === '{' ? { end: j + 1, opens: (j - i) % 2 === 1 } : null;
}

/**
 * The open `${`, the innermost last; each holds how many brackets are open of a `$(` in it that was not read as a bracket (at a quote
 * in a comment, or at `$((`), so that its text is read with the line. A `#` starts no comment inside `${...}` but in such a text.
 */
type Braces = number[];
const inPattern = (braces: Braces): boolean => braces.length > 0 && braces[braces.length - 1] === 0;

/** A plain character of the line: it opens or closes a bracket of an unread `$(`, or closes a `${`. */
function braceChar(s: string, i: number, braces: Braces): void {
  if (!braces.length) return;
  const top = braces.length - 1;
  if (s[i] === '(' && (braces[top] > 0 || s[i - 1] === '$' && opensAfterDollar(s, i))) braces[top]++;
  else if (s[i] === ')' && braces[top] > 0) braces[top]--;
  else if (s[i] === '}' && braces[top] === 0) braces.pop();
}

/** Whether the `(` at `i` stands behind a `$` that opens a `$(`: an odd run of `$` that no backslash takes the first of. */
function opensAfterDollar(s: string, i: number): boolean {
  let d = i - 1;
  while (s[d] === '$') d--;
  let b = d;
  while (s[b] === '\\') b--;
  return (i - 1 - d - (d - b) % 2) % 2 === 1;
}

/** End of a double-quoted run that starts after its opening mark (index just past the closing mark), or -1. */
function dqEnd(s: string, from: number, second: boolean): number {
  let j = from;
  let braces = 0;
  while (j < s.length) {
    const c = s[j];
    if (c === '\\') { j += 2; continue; }
    if (second && c === '$' && s[j + 1] === '{') braces++;
    if (c === '}' && braces) braces--;
    if (c === '"' && !braces) return j + 1;
    if (c === '$' && s[j + 1] === '(' && s[j + 2] !== '(') { const r = parenEnd(s, j + 2, second); if (r === -1) return -1; j = r + 1; continue; }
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
    const n = c === '$' ? dollarsBeforeQuote(s, j) : 0;
    if (n > 1) { const plain = n - n % 2; tag += s.slice(j, j + plain); j += plain; continue; } // `$$'E'` ends at `$$E`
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
 * Index past the end line of a text that starts at `from`, or -1 when no line is the end mark: the caller stops
 * reading there. This stands in for a reader of each form of arithmetic and of each rare end mark.
 * With `bracket` (inside `$(...)`) a line that is the end mark with `)` directly behind it ends the text too: the index is that `)`.
 */
function textEnd(s: string, from: number, h: { tag: string; strip: boolean }, bracket = false): number {
  let j = from;
  for (;;) { // a text that ends in a line end has one more, empty line
    const nl = s.indexOf('\n', j);
    const line = s.slice(j, nl === -1 ? s.length : nl);
    const next = nl === -1 ? s.length : nl + 1;
    const text = h.strip ? line.replace(/^\t+/, '') : line;
    if (text === h.tag) return next;
    if (bracket && text.startsWith(h.tag + ')')) return nl === -1 ? s.length - text.length + h.tag.length : nl - text.length + h.tag.length;
    if (nl === -1) return -1;
    j = next;
  }
}

/** Thrown by `parenEnd`: kg cannot tell where a text in the substitution ends, so it cannot tell where the substitution ends. */
class NoEnd extends Error {}

/**
 * Index of the `)` that closes a substitution whose text starts at `from`, or -1: skips quotes, escapes, nested brackets and texts.
 * The first reading (see `readings`) is that of the target branch: every rule added since stands behind `second`. There a comment is skipped
 * to its line end; in the first its quotes and brackets are read as code.
 */
function parenEnd(s: string, from: number, second: boolean): number {
  let depth = 1;
  let j = from;
  const bodies: { tag: string; strip: boolean }[] = [];
  const none = (): number => { if (s.includes('<<', from)) throw new NoEnd(); return -1; }; // without a `)` a text may have hidden it, in whatever bracket or quote it stands
  let noText = 0; // up to here (arithmetic, a comment) `<<` opens no text
  const braces: Braces = [];
  let wordStart = from; // where a comment can start: first, or behind a blank, line end or `; &` (reading one: also `| (`) that this loop took as itself
  while (j < s.length) {
    const c = s[j];
    if (c === '\\') { if (second && s[j + 1] === '\n' && j === wordStart) wordStart = j + 2; j += 2; continue; } // a joined line: the word still starts behind it
    if (c === '$') {
      const n = dollarsBeforeQuote(s, j);
      if (n % 2) { const k = ansiEnd(s, j + n + 1); if (k === s.length) return none(); j = k + 1; continue; }
      if (n) { j += n; continue; }
      const b = second ? dollarsBeforeBrace(s, j) : null;
      if (b) { if (b.opens) braces.push(0); j = b.end; continue; }
      if (!second && s[j + 1] === '{') { braces.push(0); j += 2; continue; }
    }
    if (second) braceChar(s, j, braces);
    else if (c === '}' && braces.length) braces.pop();
    if (c === '#' && !inPattern(braces) && j === wordStart && (!second || j >= noText)) { // inside arithmetic a `#` is a sign, not a comment
      const nl = s.indexOf('\n', j);
      if (!second) noText = Math.max(noText, nl === -1 ? s.length : nl);
      else { if (nl === -1) return none(); j = nl; continue; }
    }
    if (c === '$' && s[j + 1] === '(' && s[j + 2] !== '(') { const k = parenEnd(s, j + 2, second); if (k === -1) return none(); j = k + 1; continue; }
    if (c === "'") { const k = s.indexOf("'", j + 1); if (k === -1) return none(); j = k + 1; continue; }
    if (c === '"') { const k = dqEnd(s, j + 1, second); if (k === -1) return none(); j = k; continue; }
    if (c === '`') { const k = backtickEnd(s, j + 1); if (k === -1) return none(); j = k + 1; continue; }
    if (c === '(' && s[j + 1] === '(') noText = Math.max(noText, arithEnd(s, j));
    if (s.startsWith('<<<', j)) { j += 3; continue; }
    if (second && braces.length && '()'.includes(c)) { j++; continue; } // `${s%% (*}`: a letter of the pattern
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return j; }
    else if (c === '<' && s[j + 1] === '<' && j >= noText) {
      const h = hereDoc(s, j);
      if (h.body) bodies.push(h.body);
      j = h.end; continue;
    } else if (c === '\n') {
      j++;
      while (bodies.length) {
        const end = textEnd(s, j, bodies.shift() as { tag: string; strip: boolean }, true);
        if (end === -1) throw new NoEnd();
        j = end;
      }
      wordStart = j;
      continue;
    }
    if ((second ? ' \t;&' : ' \t;&|(').includes(c)) wordStart = j + 1;
    if (second && !braces.length && (c === '<' || c === '>') && s[j + 1] === '(') wordStart = j + 2; // `<(` and `>(` open a bracket as `$(` does: a comment can stand first
    j++;
  }
  return none();
}

/** A substitution that starts at `i` (`$(`, a backtick, `<(` or `>(`): its raw text, its inner text and the index past it; null when there is none or it has no end. */
function readSub(s: string, i: number, kinds: { dollar: boolean; backtick: boolean; process: boolean; second: boolean }): { raw: string; inner: string; end: number } | null {
  const c = s[i];
  if (kinds.dollar && c === '$' && s[i + 1] === '(' && s[i + 2] !== '(') {
    const e = parenEnd(s, i + 2, kinds.second);
    return e === -1 ? null : { raw: s.slice(i, e + 1), inner: s.slice(i + 2, e), end: e + 1 };
  }
  if (kinds.process && (c === '<' || c === '>') && s[i + 1] === '(') {
    const e = parenEnd(s, i + 2, kinds.second);
    return e === -1 ? null : { raw: s.slice(i, e + 1), inner: s.slice(i + 2, e), end: e + 1 };
  }
  if (kinds.backtick && c === '`') {
    const e = backtickEnd(s, i + 1);
    return e === -1 ? null : { raw: s.slice(i, e + 1), inner: s.slice(i + 1, e).replace(/\\([`$\\])/g, '$1'), end: e + 1 };
  }
  return null;
}

/** Index past the shell expansion that starts at the `$` or backtick at `i`, as the shell ends it; `i` itself when none starts there. */
function expansionEnd(s: string, i: number): number {
  if (s.startsWith('$((', i)) { const e = arithEnd(s, i + 1); if (e !== -1) return e; }
  if (s.startsWith('$(', i)) { const e = parenEnd(s, i + 2, true); return e === -1 ? i : e + 1; }
  if (s[i] === '`') { const e = backtickEnd(s, i + 1); return e === -1 ? i : e + 1; }
  if (!s.startsWith('${', i)) return i + (/^\$(\w+|[@*#?!$-])/.exec(s.slice(i))?.[0].length ?? 0);
  for (let j = i + 2; j < s.length;) {
    if (s[j] === '}') return j + 1;
    j = '$`'.includes(s[j]) ? Math.max(expansionEnd(s, j), j + 1) : j + 1;
  }
  return i;
}

/** A word with one sign in place of each shell expansion, so what an expansion holds is not read as part of the word; `fill` puts the expansions back. */
export function foldExpansions(word: string): { folded: string; fill: (text: string) => string } {
  const FIRST = 0xe000; // private-use signs: no address holds one
  const held: string[] = [];
  let folded = '';
  for (let i = 0; i < word.length;) {
    let end = i;
    if ('$`'.includes(word[i])) { try { end = expansionEnd(word, i); } catch (e) { if (!(e instanceof NoEnd)) throw e; } }
    if (end > i) { folded += String.fromCharCode(FIRST + held.length); held.push(word.slice(i, end)); i = end; } else folded += word[i++];
  }
  return { folded, fill: text => text.replace(/[\ue000-\uf8ff]/g, c => held[c.charCodeAt(0) - FIRST] ?? c) };
}

/** The one question about a rest kg cannot read: with its quotes and backslashes out, can it hold a push, a commit or a change? */
function mayChange(rest: string): boolean {
  const s = rest.replace(/\\\n/g, '').replace(/['"\\]/g, '');
  return (s.includes('git') && /push|commit/.test(s)) || (/gh|glab/.test(s) && /create|new|ready|merge|update|accept|api/.test(s));
}

/** Words that may stand before a command and before its bracket: `if (git push); then` has a bracket at the start of its command. */
const LEADER_WORDS = ['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{'];

/**
 * Split at `&&`, `||`, `;`, `|`, `&` and line ends, outside quotes and outside heredoc bodies;
 * drop redirections (`2>&1`, `> f`, `<f`), and drop a shell comment (an unquoted `#` that starts a word, to the line end).
 * A heredoc body is text, never a command. At a text without an end line the reading stops: the rest, from the command that
 * holds the `<<` on, is left out, and `refuse` is called when `mayChange` says so.
 */
export function splitSegments(cmd: string, refuse: () => void = () => {}, second = false): Segment[] {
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
  const braces: Braces = [];
  let stopped = false; // at a text without an end line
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
  /** kg cannot read on: the command that is read now, or the first one whose text still waits, and all behind it are not read. */
  const giveUp = (): void => {
    const from = heredocs[0] ?? { start, kept: segs.length };
    if (mayChange(cmd.slice(from.start))) refuse();
    stopped = true; segs.length = from.kept; words = []; subs = []; opens = 0; closes = 0; cur = ''; inWord = false;
  };
  const skipHeredocBodies = (): void => {
    while (heredocs.length) {
      const end = textEnd(cmd, i, heredocs[0]);
      if (end === -1) { giveUp(); return; }
      heredocs.shift();
      i = start = end; // a text that ended belongs to no later rest
    }
  };
  /** `readSub`; when kg cannot tell where the substitution ends it gives up (`stopped` is set) and this is null. */
  const subAt = (at: number, process: boolean): ReturnType<typeof readSub> => {
    try { return readSub(cmd, at, { dollar: true, backtick: true, process, second }); }
    catch (e) { if (!(e instanceof NoEnd)) throw e; giveUp(); return null; }
  };
  while (i < cmd.length && !stopped) {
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
      let inner = 0; // open `${` in this text: a quote in there closes nothing
      while (j < cmd.length && (cmd[j] !== '"' || inner)) {
        if (second && cmd[j] === '$' && cmd[j + 1] === '{') inner++;
        if (cmd[j] === '}' && inner) inner--;
        if (cmd[j] === '\\' && j + 1 < cmd.length) { cur += cmd[j + 1]; j += 2; continue; }
        const sub = subAt(j, false);
        if (sub) { cur += sub.raw; subs.push(sub.inner); j = sub.end; continue; }
        if (stopped) break;
        cur += cmd[j]; j++;
      }
      if (stopped) break;
      inWord = true; i = j + 1; continue;
    }
    const sub = subAt(i, true);
    if (stopped) break;
    if (sub) { cur += sub.raw; subs.push(sub.inner); inWord = true; i = sub.end; continue; }
    // a word that starts with an unquoted # begins a shell comment: it runs to the end of the line and is never a command or an argument
    const brace = second && c === '$' ? dollarsBeforeBrace(cmd, i) : null;
    if (brace) { if (brace.opens) braces.push(0); cur += cmd.slice(i, brace.end); inWord = true; i = brace.end; continue; }
    if (second) braceChar(cmd, i, braces);
    if (c === '#' && !inWord && !inPattern(braces) && !(second && cmd[i - 1] === '|')) { while (i < cmd.length && cmd[i] !== '\n') i++; continue; }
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
  if (!stopped && heredocs.length) { flushSeg(); skipHeredocBodies(); } // `<<` in the last line
  flushSeg();
  return segs;
}
