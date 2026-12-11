/**
 * Roles + items -> text (spec 3.1, 6.5): skeletons, any content in the declared
 * shape, table rows, the Epic text of a bead. Neutral seam module.
 */
import { sectionName } from './roles-parse.js';
import type { ListDecl, RoleSection, RolesFile } from './templates.js';

export interface ItemSpec { id: string; text: string; refs?: string[]; checked?: boolean }
export interface FillValue {
  /** Heading title of a repeating section (`{title}`). */
  title?: string;
  /** Prose lines written right under the heading. */
  lines?: string[];
  /** Items of the section's own list. */
  items?: ItemSpec[];
  /** Per part role: a line value, or items of the part's list. */
  parts?: Record<string, string | ItemSpec[]>;
  /** Table data rows, already formatted (see tableRow). */
  rows?: string[];
}
export type Fill = (decl: RoleSection, index: number) => FillValue;

export function escapeCell(s: string): string {
  return s.replace(/\|/g, '\\|');
}

export function tableRow(cells: string[]): string {
  return `| ${cells.map(escapeCell).join(' | ')} |`;
}

export function formatItem(list: ListDecl, it: ItemSpec): string {
  const refs = it.refs && it.refs.length ? ` (${it.refs.join(', ')})` : '';
  const box = list.marker === 'checkbox' ? `[${it.checked ? 'x' : ' '}] ` : '';
  return `- ${box}[${it.id}] ${it.text}${refs}`;
}

/** `repeats[sectionName]` = how many times a repeating section is written (default `min`, else 1). */
export function renderDocument(roles: RolesFile, title: string, fill: Fill, repeats: Record<string, number> = {}): string {
  const lines: string[] = [];
  if (roles.title) lines.push(roles.title.line.replace('{name}', () => title));
  for (const decl of roles.sections ?? []) {
    const count = decl.repeat ? (repeats[sectionName(decl)] ?? decl.min ?? 1) : 1;
    for (let i = 0; i < count; i++) {
      const v = fill(decl, i);
      lines.push(decl.repeat ? decl.heading.replace('{n}', String(i + 1)).replace('{title}', v.title ?? title) : decl.heading);
      if (v.lines) lines.push(...v.lines);
      if (decl.list) for (const it of v.items ?? []) lines.push(formatItem(decl.list, it));
      for (const p of decl.parts ?? []) {
        const pv = v.parts?.[p.role];
        if (p.list) { for (const it of Array.isArray(pv) ? pv : []) lines.push(formatItem(p.list, it)); }
        else if (p.line_prefix) lines.push(`${p.line_prefix} ${typeof pv === 'string' ? pv : ''}`.trimEnd());
      }
      if (decl.table) {
        lines.push(tableRow(decl.table.columns.map(c => c.header)));
        lines.push(`| ${decl.table.columns.map(() => '---').join(' | ')} |`);
        lines.push(...(v.rows ?? []));
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

/** Headings, empty part prefixes, table header, none-texts; no example text (spec 6.5). */
export function renderSkeleton(roles: RolesFile, title: string): string {
  return renderDocument(roles, title, d => ({ lines: d.none_text ? [d.none_text] : [] }));
}

/** The bead's Epic as text to parse: the title line, a blank line, the description. */
export function epicText(roles: RolesFile, title: string, description: string): string {
  const head = roles.title ? roles.title.line.replace('{name}', () => title) : title;
  return `${head}\n\n${description}\n`;
}
