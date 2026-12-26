/**
 * Architecture gate 1, coverage (Epic knowle-8py7a86): every source file a change adds or edits belongs to exactly one module of
 * each map folder that lists it as a source, and a bead names the modules its change touches. Nothing here knows a project, a
 * language or a folder layout: the source patterns come from each folder's arch-kit.yaml `check.ownership`, the owners from the
 * folder's module.yaml files (src/pr/modules.ts). No YAML dependency, no daemon.
 */
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { git, KG_DATA_EXCLUDES } from './diff-hash.js';
import { getSetting, type LoadedSettings } from './settings.js';
import { globMatch, mapPaths, readModules } from './modules.js';
import { normalizeModuleId } from '../bead-modules.js';

/** The shape of a lint `Violation` (src/pr/lint.ts), kept here so that file can import this one. */
export interface CoverageLine { rule: 'O0' | 'O2' | 'O3'; file: string; reason: string; fix?: string }

export interface Ownership { include: string[]; exclude: string[] }

/** `modules.coverage` in the shared file (locked: no other layer decides); `on` turns the O rules on, any other value is off. */
export function coverageOn(settings: LoadedSettings): boolean {
  return getSetting(settings, 'modules.coverage') === 'on';
}

// ---- the check.ownership reader ----

/** The line without its `# comment` (a `#` inside quotes stays). */
function stripComment(line: string): string {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

const unquote = (s: string): string => s.trim().replace(/^(["'])(.*)\1$/, '$2');
const inlineItems = (s: string): string[] => s.split(',').map(unquote).filter(Boolean);
const indentOf = (l: string): number => l.length - l.trimStart().length;

/**
 * `check.ownership` of an arch-kit.yaml text, in the two forms the architect-docs skill writes: one line
 * `ownership: {include: [..], exclude: [..]}` and the block form (`include:` and `exclude:` each with an inline list or `- "..."`
 * items, `#` comments anywhere). Null when the text has no such entry.
 */
export function parseOwnership(text: string): Ownership | null {
  const lines = text.split('\n').map(stripComment);
  const check = lines.findIndex(l => /^check:\s*$/.test(l));
  if (check === -1) return null;
  let at = -1;
  for (let i = check + 1; i < lines.length; i++) {
    if (lines[i].trim() === '') continue;
    if (indentOf(lines[i]) === 0) break; // the next top-level key ends the check section
    if (/^\s+ownership:/.test(lines[i])) { at = i; break; }
  }
  if (at === -1) return null;
  const rest = lines[at].replace(/^\s+ownership:/, '').trim();
  const out: Ownership = { include: [], exclude: [] };
  if (rest.startsWith('{')) {
    for (const key of ['include', 'exclude'] as const) {
      const m = new RegExp(`${key}:\\s*\\[([^\\]]*)\\]`).exec(rest);
      if (m) out[key] = inlineItems(m[1]);
    }
    return out;
  }
  const base = indentOf(lines[at]);
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() === '') continue;
    if (indentOf(l) <= base) break;
    const m = /^\s+(include|exclude):\s*(.*)$/.exec(l);
    if (!m) continue;
    const key = m[1] as 'include' | 'exclude';
    const inline = /^\[([^\]]*)\]/.exec(m[2].trim());
    if (inline) { out[key] = inlineItems(inline[1]); continue; }
    const keyIndent = indentOf(l);
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() === '') continue;
      const item = /^\s+-\s+(.*)$/.exec(lines[j]);
      if (!item || indentOf(lines[j]) <= keyIndent) break;
      out[key].push(unquote(item[1]));
    }
  }
  return out;
}

/** The `check.ownership` of `<root>/<folder>/arch-kit.yaml`; null when the file or the entry is missing. */
export function readOwnership(root: string, folder: string): Ownership | null {
  const file = join(root, folder, 'arch-kit.yaml');
  return existsSync(file) ? parseOwnership(readFileSync(file, 'utf-8')) : null;
}

// ---- the judged files ----

/** The paths a change adds or edits between `base` and `head` (a deleted path is not judged; a rename is its new path), KG data paths left out. */
export function judgedPaths(root: string, base: string, head: string): string[] {
  const r = git(root, ['-c', 'core.quotepath=off', 'diff', '--name-only', '--relative', '--no-renames', '--diff-filter=d', base, head, '--', '.', ...KG_DATA_EXCLUDES]);
  if (r.status !== 0) throw new Error(`git diff failed: ${r.stderr.trim()}`);
  return r.stdout.split('\n').filter(Boolean);
}

export interface Judgement {
  /** Folders that declare a check.ownership include. */
  declared: number;
  faults: CoverageLine[];
  info: string[];
  /** Module ids (upper case, number order) that the judged files map to. */
  touched: string[];
  /** The judged files that some folder lists as a source. */
  judged: number;
}

const byNumber = (a: string, b: string): number => Number(a.slice(1)) - Number(b.slice(1));
const isSource = (o: Ownership, p: string): boolean => o.include.some(g => globMatch(g, p)) && !o.exclude.some(g => globMatch(g, p));
const joinIds = (ids: string[]): string => (ids.length > 2 ? `${ids.slice(0, -1).join(', ')} and ${ids[ids.length - 1]}` : ids.join(' and '));

/** O2 for each folder, judged on its own: a file owned once in each of two folders is fine. */
export function judgePaths(root: string, folders: string[], paths: string[]): Judgement {
  const j: Judgement = { declared: 0, faults: [], info: [], touched: [], judged: 0 };
  const touched = new Set<string>();
  const judged = new Set<string>();
  for (const folder of folders) {
    const own = readOwnership(root, folder);
    if (!own || own.include.length === 0) {
      j.info.push(`info: O2 skipped for ${folder}: its arch-kit.yaml declares no check.ownership include`);
      continue;
    }
    j.declared++;
    const mods = readModules(root, [folder]);
    for (const p of paths.filter(x => isSource(own, x))) {
      judged.add(p);
      const owners = mapPaths(mods, [p]).modules.map(m => m.module.id);
      if (owners.length === 0) {
        j.faults.push({ rule: 'O2', file: p, reason: `no module of ${folder} owns it`, fix: `add "${p}" to the owns list of one ${folder}/M<nn>-<name>/module.yaml, or a new module (architect-docs skill: archdocs new module), or add a pattern to check.ownership exclude when it needs no module` });
      } else if (owners.length > 1) {
        j.faults.push({ rule: 'O2', file: p, reason: `owned by ${joinIds(owners)} of ${folder}`, fix: 'keep it in one owns list' });
      } else {
        const id = normalizeModuleId(owners[0]);
        if (id) touched.add(id);
      }
    }
  }
  j.touched = [...touched].sort(byNumber);
  j.judged = judged.size;
  return j;
}

// ---- the faults ----

const O0_FIX_CHECK = 'write a module map (architect-docs skill: docs/<name>/arch-kit.yaml with check: ownership: {include: [...]}, and a module.yaml with owns per module), or remove the check-mode step from the CI job';

/** O0: the rule is on and no folder says which files need a module. `checkMode` has its own text, because the setting plays no part there. */
export function o0Line(checkMode: boolean, sharedName: string): CoverageLine {
  return checkMode
    ? { rule: 'O0', file: 'change', reason: 'no arch-kit.yaml declares check.ownership, so check mode has nothing to judge', fix: O0_FIX_CHECK }
    : { rule: 'O0', file: 'change', reason: 'modules.coverage is on but no arch-kit.yaml declares check.ownership', fix: `add check: ownership: {include: [<patterns of the files that need a module>], exclude: []} to docs/<map>/arch-kit.yaml, or set modules.coverage off in ${sharedName}` };
}

/** O3: one line per touched module the bead does not name (module ids are compared upper case; one id counts once across folders). */
export function o3Lines(touched: string[], bead: { ref: string; modules: string[] }): CoverageLine[] {
  const named = [...new Set(bead.modules.map(m => normalizeModuleId(m)).filter((m): m is string => !!m))].sort(byNumber);
  const missing = touched.filter(m => !named.includes(m));
  const quote = (ids: string[]): string => `[${ids.map(i => `"${i}"`).join(',')}]`;
  return missing.map(m => named.length === 0
    ? { rule: 'O3' as const, file: 'packet.json', reason: `the change touches ${m} and bead ${bead.ref} names no modules`, fix: `issue_update {issue_ref: "${bead.ref}", modules: ${quote(touched)}}` }
    : { rule: 'O3' as const, file: 'packet.json', reason: `the change touches ${m}, bead ${bead.ref} names ${named.join(', ')}`, fix: `issue_update {issue_ref: "${bead.ref}", modules: ${quote([...named, ...missing].sort(byNumber))}, modules_reason: "<why the work spans ${m}>"}` });
}

/** The info line of a bead that names no modules (plain and planning runs; the final lint faults it as O3 when files touch a module). */
export const o3Info = (ref: string): string => `info: O3 bead ${ref} names no modules | fix: kg change modules --paths <files you change>, then issue_update {issue_ref: "${ref}", modules: [...]}`;

export interface CoverageInput {
  root: string; folders: string[];
  /** The diff range; null when there is none (a planning run, or no diff hash). */
  range: { base: string; head: string } | null;
  /** The bead of the packet; null when it cannot be read (B1 says so). */
  bead: { ref: string; modules: string[] } | null;
  complete: boolean;
  /** What the O0 fix calls the shared settings file (`LoadedSettings.names.shared`). */
  sharedName: string;
}

/** The O0, O2 and O3 lines of a lint run with `modules.coverage` on. */
export function coverageLint(i: CoverageInput): { faults: CoverageLine[]; info: string[] } {
  const faults: CoverageLine[] = [];
  const info: string[] = [];
  if (i.folders.length === 0) return { faults, info }; // no map: the project is told how to start by doctor and prime, never faulted (AC-2, BR-7)
  const j = judgePaths(i.root, i.folders, i.range ? judgedPaths(i.root, i.range.base, i.range.head) : []);
  info.push(...j.info);
  if (j.declared === 0) {
    const l = o0Line(false, i.sharedName);
    if (i.range) faults.push(l); else info.push(`info: ${l.rule} ${l.reason} | fix: ${l.fix}`);
    return { faults, info };
  }
  faults.push(...j.faults);
  if (i.bead) {
    if (i.complete && i.range) faults.push(...o3Lines(j.touched, i.bead));
    else if (i.bead.modules.length === 0) info.push(o3Info(i.bead.ref));
  }
  return { faults, info };
}
