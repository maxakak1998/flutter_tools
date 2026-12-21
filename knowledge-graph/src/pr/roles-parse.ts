/**
 * Text + roles -> items with ids, references, parts, table rows and citations
 * (spec 6.3, 7.2). Neutral seam module: no template word appears here.
 */
import { headingPattern, type ListDecl, type RoleSection, type RolesFile } from './templates.js';

export interface Item {
  id: string; prefix: string; role: string; file: string; line: number;
  text: string; refs: string[]; checked: boolean | null; phase: number | null;
  /** Ids named by a trailing `(after T-a, T-b)` group; empty for every other item. */
  after: string[];
}
export interface BadItem { file: string; line: number; role: string; raw: string; reason: string }
export interface TableRow { line: number; cells: string[]; byRole: Record<string, string>; id: string | null }
export interface ParsedTable { role: string; headerLine: number; separatorLine: number | null; endLine: number; headers: string[]; rows: TableRow[] }
export interface BodyLine { line: number; text: string; fenced: boolean }
export interface ParsedSection { decl: RoleSection; headingLine: number; repeatIndex: number; phase: number | null; title: string | null; body: BodyLine[] }
export interface ParsedPart { role: string; section: string; line: number; prefix: string; value: string }
export interface Citation { kind: 'file' | 'test'; path: string; line?: number; name?: string; at: number; item: string | null }
export interface ParsedFile {
  name: string; label: string; lines: string[];
  sections: ParsedSection[]; items: Item[]; badItems: BadItem[]; parts: ParsedPart[]; tables: ParsedTable[]; citations: Citation[];
}

export const ID_TAG = /^\[([A-Z]+)-(\d+(?:\.\d+)?)\]\s*(.*)$/;
/** An id tag of the list's own prefix whose number part is anything: it gets a fault that names the form to use. */
const LOOSE_TAG = /^\[([A-Z]+)-([^\]\s]+)\]/;
const USED_TAG = /^- (?:\[[ xX]\]\s+)?\[([A-Z]+)-(\d+(?:\.\d+)?)\]/;
const CHECKBOX = /^\[( |x|X)\]\s+(.*)$/;
const REFS_AT_END = /\s*\(([A-Z]+-\d+(?:\.\d+)?(?:\s*,\s*[A-Z]+-\d+(?:\.\d+)?)*)\)\s*$/;
const AFTER_AT_END = /\s*\(after\s+([A-Z]+-\d+(?:\.\d+)?(?:\s*,\s*[A-Z]+-\d+(?:\.\d+)?)*)\)\s*$/;
const ROW_ID =/^\[([A-Z]+-\d+(?:\.\d+)?)\]/;
const FENCE = /^ {0,3}```/; // at most three spaces, as the heading rule: run output is written four spaces in
export const TEST_CITE = /\btest:([^\s`|,)]+?)::([^`|,)\n]+)/g;
export const FILE_CITE = /\bfile:(?!\/\/)([^\s`|,);:]+)(?::(\d+))?/g; // `file://` is a URL, not a citation

export function sectionName(decl: RoleSection): string {
  return decl.role === 'section' ? (decl.key ?? '') : decl.role;
}

export function splitRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return inner.split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
}

/** `used`: the numbers already taken in this list (in this phase for a phase list); the fault suggests the next free one. */
export function parseItemLine(raw: string, list: ListDecl, role: string, file: string, line: number, phase: number | null, used: number[] = []): Item | BadItem {
  const bad = (reason: string): BadItem => ({ file, line, role, raw, reason });
  let rest = raw.slice(2);
  let checked: boolean | null = null;
  if (list.marker === 'checkbox') {
    const cb = CHECKBOX.exec(rest);
    if (!cb) return bad('expected a checkbox item "- [ ] ..."');
    checked = cb[1] !== ' ';
    rest = cb[2];
  }
  const next = Math.max(0, ...used) + 1;
  const numberFault = (text: string): BadItem => {
    if (list.id_scope !== 'phase') return bad(`id ${list.id_prefix}-${text} must be ${list.id_prefix}-<n>: use a whole number, such as ${list.id_prefix}-${next}`);
    const own = /^(\d+)[.-]/.exec(text)?.[1];
    const at = own !== undefined ? Number(own) : (phase ?? 1);
    return bad(`id ${list.id_prefix}-${text} must be ${list.id_prefix}-${at}.<n>: use phase and number, such as ${list.id_prefix}-${at}.${at === (phase ?? 1) ? next : 1}`);
  };
  const idm = ID_TAG.exec(rest);
  if (!idm) {
    const loose = LOOSE_TAG.exec(rest);
    if (loose && loose[1] === list.id_prefix) return numberFault(loose[2]);
    return bad(`item has no id (expected prefix ${list.id_prefix})`);
  }
  const [, prefix, num, after] = idm;
  if (prefix !== list.id_prefix) return bad(`id ${prefix}-${num} has the wrong prefix (expected ${list.id_prefix})`);
  if (list.id_scope === 'phase') {
    if (!/^\d+\.\d+$/.test(num)) return numberFault(num);
    if (phase !== null && Number(num.split('.')[0]) !== phase) return bad(`id ${prefix}-${num} must be ${prefix}-${phase}.<n> in this phase`);
  } else if (!/^\d+$/.test(num)) return numberFault(num);
  // Trailing groups come off the end in any order: any number of (after ...) groups and one refs group.
  let body = after;
  let refs: string[] = [];
  let refsTaken = false;
  const afterIds: string[] = [];
  for (;;) {
    const afterm = AFTER_AT_END.exec(body);
    if (afterm) { afterIds.unshift(...afterm[1].split(',').map(s => s.trim())); body = body.slice(0, afterm.index); continue; }
    const refm = refsTaken ? null : REFS_AT_END.exec(body);
    if (!refm) break;
    refs = refm[1].split(',').map(s => s.trim());
    refsTaken = true;
    body = body.slice(0, refm.index);
  }
  const text = body.trim();
  return { id: `${prefix}-${num}`, prefix, role, file, line, text, refs, checked, phase, after: [...new Set(afterIds)] };
}

export function parseFile(name: string, text: string, roles: RolesFile): ParsedFile {
  const label = `${name}.md`;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const fenced: boolean[] = [];
  let inFence = false;
  for (const l of lines) { const f = FENCE.test(l); fenced.push(inFence || f); if (f) inFence = !inFence; }

  const decls = roles.sections ?? [];
  const starts: { idx: number; decl: RoleSection; phase: number | null; title: string | null }[] = [];
  lines.forEach((l, i) => {
    if (fenced[i]) return;
    const t = l.trim();
    for (const d of decls) {
      if (d.repeat) {
        const m = headingPattern(d.heading).exec(t);
        if (m) { starts.push({ idx: i, decl: d, phase: m.groups?.n ? Number(m.groups.n) : null, title: m.groups?.title ?? null }); return; }
      } else if (t === d.heading) { starts.push({ idx: i, decl: d, phase: null, title: null }); return; }
    }
  });

  const sections: ParsedSection[] = [];
  const items: Item[] = [];
  const badItems: BadItem[] = [];
  const parts: ParsedPart[] = [];
  const tables: ParsedTable[] = [];
  const repeatCount = new Map<RoleSection, number>();
  /** The section opened at `from` ends at the next declared start, or earlier at an undeclared heading (up to 3 leading spaces) with as many or fewer `#` marks (a deeper heading stays inside). */
  const marks = (l: string) => /^ {0,3}(#{1,6})\s/.exec(l)?.[1].length ?? 0; // 4 or more leading spaces is code (captured run output), as in Markdown
  const sectionEnd = (from: number, next: number): number => {
    const own = marks(lines[from]);
    if (own === 0) return next;
    for (let i = from + 1; i < next; i++) if (!fenced[i] && marks(lines[i]) > 0 && marks(lines[i]) <= own) return i;
    return next;
  };
  starts.forEach((s, k) => {
    const end = sectionEnd(s.idx, k + 1 < starts.length ? starts[k + 1].idx : lines.length);
    const body: BodyLine[] = [];
    for (let i = s.idx + 1; i < end; i++) body.push({ line: i + 1, text: lines[i], fenced: fenced[i] });
    const repeatIndex = repeatCount.get(s.decl) ?? 0;
    repeatCount.set(s.decl, repeatIndex + 1);
    sections.push({ decl: s.decl, headingLine: s.idx + 1, repeatIndex, phase: s.phase, title: s.title, body });
    const sec = sectionName(s.decl);

    const takeList = (list: ListDecl, role: string) => {
      const used: number[] = [];
      for (const b of body) {
        const m = b.fenced ? null : USED_TAG.exec(b.text);
        if (!m || m[1] !== list.id_prefix) continue;
        const n = list.id_scope === 'phase' ? (m[2].includes('.') && (s.phase === null || Number(m[2].split('.')[0]) === s.phase) ? Number(m[2].split('.')[1]) : NaN) : (/^\d+$/.test(m[2]) ? Number(m[2]) : NaN);
        if (!Number.isNaN(n)) used.push(n);
      }
      for (const b of body) {
        if (b.fenced || !b.text.startsWith('- ')) continue;
        const r = parseItemLine(b.text, list, role, label, b.line, s.phase, used);
        if ('reason' in r) badItems.push(r); else items.push(r);
      }
    };
    if (s.decl.list) takeList(s.decl.list, s.decl.role);
    for (const p of s.decl.parts ?? []) {
      if (p.list) takeList(p.list, p.role);
      if (p.line_prefix) {
        for (const b of body) {
          if (b.fenced) continue;
          const t = b.text.trimStart();
          if (t.startsWith(p.line_prefix)) parts.push({ role: p.role, section: sec, line: b.line, prefix: p.line_prefix, value: t.slice(p.line_prefix.length).trim() });
        }
      }
    }
    if (s.decl.table) {
      const tbl = s.decl.table;
      const rowsAt = body.filter(b => !b.fenced);
      const hi = rowsAt.findIndex(b => b.text.trimStart().startsWith('|'));
      if (hi !== -1) {
        const headers = splitRow(rowsAt[hi].text);
        let j = hi + 1;
        let separatorLine: number | null = null;
        if (rowsAt[j] && /^\|?\s*:?-{3,}/.test(rowsAt[j].text.trim())) { separatorLine = rowsAt[j].line; j++; }
        const rows: TableRow[] = [];
        let endLine = separatorLine ?? rowsAt[hi].line;
        for (; j < rowsAt.length && rowsAt[j].text.trimStart().startsWith('|'); j++) {
          const cells = splitRow(rowsAt[j].text);
          const byRole: Record<string, string> = {};
          tbl.columns.forEach((c, ci) => { const at = headers.indexOf(c.header); byRole[c.role] = cells[at === -1 ? ci : at] ?? ''; });
          const idm = ROW_ID.exec(byRole.requirement ?? '');
          rows.push({ line: rowsAt[j].line, cells, byRole, id: idm ? idm[1] : null });
          endLine = rowsAt[j].line;
        }
        tables.push({ role: s.decl.role, headerLine: rowsAt[hi].line, separatorLine, endLine, headers, rows });
      }
    }
  });

  const itemAtLine = new Map(items.map(i => [i.line, i.id]));
  const citations: Citation[] = [];
  // the test-result section holds run output copied by `kg pr evidence sync`: written by programs, not cited by a person
  const computed = new Set<number>();
  for (const sec of sections) if (sec.decl.role === 'test_result') for (const b of sec.body) computed.add(b.line);
  lines.forEach((l, i) => {
    if (fenced[i] || computed.has(i + 1)) return;
    for (const m of l.matchAll(TEST_CITE)) citations.push({ kind: 'test', path: m[1], name: m[2].trim(), at: i + 1, item: itemAtLine.get(i + 1) ?? null });
    for (const m of l.matchAll(FILE_CITE)) citations.push({ kind: 'file', path: m[1], ...(m[2] ? { line: Number(m[2]) } : {}), at: i + 1, item: itemAtLine.get(i + 1) ?? null });
  });

  return { name, label, lines, sections, items, badItems, parts, tables, citations };
}
