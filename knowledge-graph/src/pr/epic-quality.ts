/**
 * Epic wording checks read from the roles file (the terms section, the sections whose numbers are claims, the source form):
 * every backticked name and file path is explained, every claimed number is sourced. Neutral seam module: no template word here.
 */
import { TEST_CITE, FILE_CITE, type ParsedFile } from './roles-parse.js';
import type { RolesFile, SourcesDecl } from './templates.js';
import type { Violation } from './lint.js';

const FENCE = /^\s*```/;
const BACKTICKED = /`([^`\n]+)`/g;
/** A candidate path: segments joined by slashes (a URL's slash is not preceded by a path character); `isPath` decides. */
/** A citation written whole inside backticks. */
const BACKTICKED_CITE = new RegExp(`\`(?:${TEST_CITE.source}|${FILE_CITE.source})\``, 'g');
const SEGMENT = String.raw`(?:[\w@.-]|<[\w@.-]+>)+`; // a placeholder part such as <id> is part of the path, not a cut
const PATH_CANDIDATE = new RegExp(String.raw`(?<![\w./:@-])\.?${SEGMENT}(?:\/${SEGMENT})+\/?`, 'g');
const PLACEHOLDER = /^<[^<>]+>$/;
/** A file reference (a path candidate, or a file name with an extension) followed by `:<line>` and then `:<column>` or `-<end line>`: a place in a file, never a name or a number to source. */
const FILE_REF = String.raw`(?:\.?${SEGMENT}(?:\/${SEGMENT})+\/?|[\w@-][\w@.-]*\.[A-Za-z][A-Za-z0-9]*)`;
const LOCATION_TAIL = String.raw`:\d+(?::\d+|-\d+)?`;
const FILE_LOCATION = new RegExp(String.raw`(?<![\w./:@-])(${FILE_REF})${LOCATION_TAIL}(?![\w])`, 'g');
const FILE_LOCATION_WHOLE = new RegExp(String.raw`^(${FILE_REF})${LOCATION_TAIL}$`);
const DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
const ID = /\b[A-Z]+-\d+(?:\.\d+)?\b/g;
const MIXED_WORD = /\b(?=\w*\d)(?=\w*[A-Za-z_])\w+\b/g;
/** A time of day (`9:05`, `10:30`, `9:05:07`), a number after `#` and a number right after a label word are names of places, not counts. */
const CLOCK = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g;
const HASH_NUMBER = /#\d+/g;
const LABEL_WORDS = ['item', 'step', 'phase', 'line', 'section', 'row', 'round', 'version', 'rule', 'task', 'part'];
const LABEL_NUMBER = new RegExp(String.raw`\b(?:${LABEL_WORDS.join('|')})\s+\d+\b`, 'gi');
const LIST_LEAD = /^(?:[-*]\s+|\d+[.)]\s+)/;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text with every citation (`file:<path>[:line]`, `test:<file>::<name>`; lint's own forms) taken out: a citation is a source, not a name. */
function withoutCitations(text: string): string {
  return text.replace(BACKTICKED_CITE, ' ').replace(TEST_CITE, ' ').replace(FILE_CITE, ' ');
}

/** The text with every source group (opening, anything, closing) taken out. */
function withoutSources(text: string, src: SourcesDecl | undefined): string {
  if (!src) return text;
  return text.replace(new RegExp(`${esc(src.prefix)}.*?${esc(src.suffix)}`, 'g'), '');
}

/** One or more backticked names joined by `,`, `/`, `and` or `or`, then the colon and an explanation. */
const GROUPED_TERMS = /^((?:`[^`]+`)(?:(?:\s*[,/]\s*|\s+(?:and|or)\s+)`[^`]+`)*)\s*:\s*\S/;

/** Names of a terms item ("- name: explanation", the name backticked or not; several backticked names joined by `,`, `/`, `and` or `or`, or plain names joined by `,`, are each a name), or [] when the item explains nothing. */
function termNames(line: string): string[] {
  const rest = line.slice(2).trim();
  const grouped = GROUPED_TERMS.exec(rest);
  if (grouped) return [...grouped[1].matchAll(/`([^`]+)`/g)].map(m => m[1].trim());
  const m = /^([^`:][^:]*?)\s*:\s+\S/.exec(rest);
  return m ? m[1].split(',').map(x => x.trim()).filter(Boolean) : [];
}

/**
 * A candidate is a path when it cannot be two plain words joined by a slash: it has an extension, a trailing slash, two or more
 * slashes, a leading dot, or a hyphen or underscore in a segment; numbers only (a date, a fraction) is never a path.
 */
function isPath(tok: string): boolean {
  const segs = tok.split('/').filter(Boolean);
  if (segs.every(x => /^\d+$/.test(x))) return false;
  return /\.[A-Za-z][A-Za-z0-9]*$/.test(tok) || tok.endsWith('/') || segs.length >= 3 || tok.startsWith('.') || segs.some(x => /[-_]/.test(x));
}

/** A backticked span that shows what to type or what appears (white space inside, or the same plain quote mark on both ends) is an example, never a name. */
function isExample(text: string): boolean {
  return /\s/.test(text) || (text.length >= 2 && (text[0] === '"' || text[0] === "'") && text[text.length - 1] === text[0]);
}

/** Names the text uses as internal names: backticked words (examples and item ids are not names; a file location is its file), then file paths in the rest of the line. */
function namesIn(line: string, idKind: RegExp | null): string[] {
  const found: string[] = [];
  const rest = line.replace(BACKTICKED, (_m, inner: string) => {
    const t = inner.trim();
    if (isExample(t) || (idKind && idKind.test(t))) return ' ';
    found.push(FILE_LOCATION_WHOLE.exec(t)?.[1] ?? t);
    return ' ';
  });
  for (const m of rest.matchAll(PATH_CANDIDATE)) {
    const tok = m[0].replace(/[.,;:]+$/, '');
    if (isPath(tok)) found.push(tok);
  }
  return found;
}

/** `^(?:R|E|EV)-\d+(?:\.\d+)?$` over the item id prefixes the template set declares, or null when none are given (the old reading). */
function idKindPattern(idKinds: readonly string[] | undefined): RegExp | null {
  return idKinds?.length ? new RegExp(`^(?:${idKinds.map(esc).join('|')})-\\d+(?:\\.\\d+)?$`) : null;
}

/** A name is explained by a Terms item of the same name, or (a path) by a Terms folder holding it by whole path parts; a `<...>` part of the folder matches any one part. */
function isExplained(name: string, explained: Set<string>): boolean {
  if (explained.has(name)) return true;
  if (!name.includes('/')) return false;
  const np = name.split('/').filter(Boolean);
  for (const t of explained) {
    if (!t.includes('/')) continue;
    const tp = t.split('/').filter(Boolean);
    if (tp.length <= np.length && tp.every((part, i) => part === np[i] || PLACEHOLDER.test(part))) return true;
  }
  return false;
}

/** The fix text of P5: the backticked item form (the form every parser reads, also for a name ending in a colon); a path also gets its folder and the citation way out. */
function termsFix(name: string): string {
  const item = (n: string) => `"- \`${n}\`: <what it means in everyday words>"`;
  const base = `add the item ${item(name)} to the terms section`;
  if (!name.includes('/')) return `${base}, or write it in plain words`;
  const folder = name.replace(/\/[^/]*\/?$/, '/');
  return `${base}, or one item ${item(folder)} for its folder (it explains every file in it); a file: citation (source: file:<path>) needs no item; or write it in plain words`;
}

function checkTerms(pf: ParsedFile, roles: RolesFile, idKinds?: readonly string[]): Violation[] {
  const terms = pf.sections.filter(s => s.decl.role === 'terms');
  if (terms.length === 0) return [];
  const inTerms = new Set<number>();
  const explained = new Set<string>();
  for (const s of terms) {
    inTerms.add(s.headingLine);
    for (const b of s.body) {
      inTerms.add(b.line);
      if (!b.fenced && b.text.startsWith('- ')) for (const n of termNames(b.text)) explained.add(n.replace(/`/g, '').trim());
    }
  }
  const v: Violation[] = [];
  for (const s of terms) {
    const lines = s.body.filter(b => !b.fenced && b.text.trim());
    const none = s.decl.none_text;
    const isNone = (t: string) => none !== undefined && t.trim() === none;
    const mixed = lines.length > 1 && lines.some(b => isNone(b.text));
    for (const b of lines) {
      if (b.text.startsWith('- ') && termNames(b.text).length > 0 && !isNone(b.text)) continue;
      if (isNone(b.text) && !mixed) continue;
      const why = isNone(b.text) ? 'says it explains nothing and also holds other lines' : 'is neither an item (a dash, the name, a colon, the explanation) nor the none-text';
      v.push({ rule: 'P5', file: pf.label, line: b.line, reason: `the terms section line "${b.text.trim().slice(0, 60)}" ${why}`, fix: 'keep one item per name, or only the none-text when the Epic uses no name or path' });
    }
  }
  const idKind = idKindPattern(idKinds);
  const reported = new Set<string>();
  let fenced = false;
  pf.lines.forEach((raw, i) => {
    const isFence = FENCE.test(raw);
    const skip = fenced || isFence || inTerms.has(i + 1);
    if (isFence) fenced = !fenced;
    if (skip) return;
    for (const name of namesIn(withoutCitations(withoutSources(raw, roles.sources)), idKind)) {
      if (isExplained(name, explained) || reported.has(name)) continue;
      reported.add(name);
      v.push({ rule: 'P5', file: pf.label, line: i + 1, reason: `"${name}" is used but the terms section does not explain it`, fix: termsFix(name) });
    }
  });
  return v;
}

/** Sentences of a line: a break at . ! or ? followed by a space or the end, never inside brackets. */
export function sentencesOf(line: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && '.!?'.includes(c) && (i + 1 === line.length || /\s/.test(line[i + 1]))) { out.push(line.slice(start, i + 1)); start = i + 1; }
  }
  out.push(line.slice(start));
  return out.map(s => s.trim()).filter(Boolean);
}

/** True when the sentence states a number: digits left once dates, ids, mixed words, times, `#` numbers, label numbers, backticked text and sources are taken out. */
function holdsNumber(sentence: string, src: SourcesDecl): boolean {
  const plain = withoutSources(sentence, src).replace(BACKTICKED, ' ').replace(FILE_LOCATION, ' ').replace(DATE, ' ').replace(ID, ' ').replace(MIXED_WORD, ' ').replace(CLOCK, ' ').replace(HASH_NUMBER, ' ').replace(LABEL_NUMBER, ' ');
  return /\d/.test(plain);
}

/** True when the sentence ends in one source group whose every part is `kind<sep>value` with a declared kind. */
function endsInSource(sentence: string, src: SourcesDecl): boolean {
  const t = sentence.replace(/[.!?]+$/, '').trim();
  if (!t.endsWith(src.suffix)) return false;
  const at = t.lastIndexOf(src.prefix);
  if (at === -1) return false;
  const inner = t.slice(at + src.prefix.length, t.length - src.suffix.length);
  const kinds = src.kinds.map(esc).join('|');
  return inner.split(src.separator).every(part => new RegExp(`^\\s*(?:${kinds}):\\S`).test(part));
}

function checkSources(pf: ParsedFile, roles: RolesFile): Violation[] {
  const src = roles.sources;
  const v: Violation[] = [];
  for (const s of pf.sections) {
    if (!s.decl.sourced || !src) continue;
    for (const b of s.body) {
      if (b.fenced || !b.text.trim()) continue;
      for (const sentence of sentencesOf(b.text.trim().replace(LIST_LEAD, ''))) {
        if (holdsNumber(sentence, src) && !endsInSource(sentence, src)) {
          const shown = sentence.length > 80 ? `${sentence.slice(0, 77)}...` : sentence;
          v.push({ rule: 'P6', file: pf.label, line: b.line, reason: `the sentence "${shown}" holds a number without a source`, fix: `end the sentence with ${src.prefix}<${src.kinds.join('|')}>:<value>${src.suffix}, or write the number out of the claim` });
        }
      }
    }
  }
  return v;
}

/** P5 (a name the terms section does not explain) and P6 (a claimed number with no source), over one parsed file. */
export function checkEpicQuality(pf: ParsedFile, roles: RolesFile, idKinds?: readonly string[]): Violation[] {
  return [...checkTerms(pf, roles, idKinds), ...checkSources(pf, roles)];
}
