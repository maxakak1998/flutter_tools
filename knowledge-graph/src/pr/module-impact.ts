/**
 * Architecture gate 3, the impact statement (bead knowle-qmv1pu3): every module the change touches carries a verdict,
 * `changed` (the change also edits the module's docs folder) or `unchanged` (with the reason the docs still hold), in the
 * packet record `modules.md`. This file holds the touched-module read, the record's parser and writer, the J1-J6 faults,
 * the validator's facts and the change body's table. Nothing here names a project, a language or a folder layout: the module
 * map is whatever `readModules` finds in the work folder, and the switch is the setting `modules.impact` (default off).
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { git, changedPaths, packetDiffHash } from './diff-hash.js';
import { architectDocFolders, mapPaths, readModules, type ModuleInfo } from './modules.js';
import { getSetting, type LoadedSettings } from './settings.js';
import { moduleCard } from '../module-awareness.js';
import type { Opened } from './packet-store.js';
import type { Violation } from './lint.js';

export const IMPACT_FILE = 'modules.md';
export type Verdict = 'changed' | 'unchanged' | '?';

export interface Touched { module: ModuleInfo; paths: string[]; docsDir: string; docsTouched: boolean }
/** One table row of the record: `raw` is the line as written, `module` its first cell, `reason` its third. */
export interface ImpactRow { line: number; raw: string; module: string; id: string; verdict: Verdict | null; reason: string; cells: number }
export interface ImpactProblem { line: number; reason: string }
export interface ParsedImpact { rows: ImpactRow[]; problems: ImpactProblem[] }

/** `modules.impact` is on only when the shared settings file says `on`; any other value or none is off. */
export const impactOn = (s: LoadedSettings): boolean => getSetting(s, 'modules.impact') === 'on';

const configuredFolders = (s: LoadedSettings): string[] => {
  const v = getSetting(s, 'pr.grounding.architect_docs');
  return Array.isArray(v) ? v.map(String) : [];
};

const posixDir = (p: string): string => dirname(p).split('\\').join('/');

/** The modules whose owns lists hold a path of the diff, in map order; an unowned path adds none (gate 1's concern). */
export function touchedModules(mods: ModuleInfo[], paths: string[]): Touched[] {
  return mapPaths(mods, paths).modules.map(({ module, paths: own }) => {
    const docsDir = posixDir(module.moduleYaml);
    return { module, paths: own, docsDir, docsTouched: paths.some(p => p.startsWith(`${docsDir}/`)) };
  });
}

const label = (m: ModuleInfo): string => `${m.id} ${m.name}`.trimEnd();

/** Files of the module map folders that differ from the head commit in the work folder (changed, deleted, staged or untracked). */
export function uncommittedMapEdits(workDir: string, configured: string[]): string[] {
  let folders = configured;
  if (folders.length === 0) {
    const set = new Set(architectDocFolders(workDir, []));
    for (const l of git(workDir, ['-c', 'core.quotepath=off', 'ls-tree', '-r', '--name-only', 'HEAD', '--', 'docs']).stdout.split('\n')) {
      const m = /^docs\/([^/]+)\/arch-kit\.yaml$/.exec(l.trim());
      if (m) set.add(`docs/${m[1]}`);
    }
    folders = [...set].sort();
  }
  if (folders.length === 0) return [];
  const prefix = git(workDir, ['rev-parse', '--show-prefix']).stdout.trim();
  const out = git(workDir, ['-c', 'core.quotepath=off', 'status', '--porcelain', '--untracked-files=all', '--', ...folders]).stdout;
  const paths = new Set<string>();
  for (const l of out.split('\n')) {
    if (l.length < 4) continue;
    for (const p of l.slice(3).split(' -> ')) paths.add(prefix && p.startsWith(prefix) ? p.slice(prefix.length) : p);
  }
  return [...paths].sort();
}

// ---------- the record ----------

const SEPARATOR = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const TITLE = '# Module impact';
const SENTENCE = "One row per module the change touches. Verdict: changed (this change edits the module's docs folder) or unchanged (write why the docs still hold).";
const HEADER = ['| Module | Verdict | Reason |', '| --- | --- | --- |'];

/** The table rows of `modules.md` (non-table lines are ignored) and the rows that do not parse. */
export function parseImpact(text: string): ParsedImpact {
  const rows: ImpactRow[] = [];
  const problems: ImpactProblem[] = [];
  const seen = new Set<string>();
  text.replace(/\r\n/g, '\n').split('\n').forEach((raw, i) => {
    const line = i + 1;
    const t = raw.trim();
    if (!t.startsWith('|') || SEPARATOR.test(t)) return;
    const cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
    if (cells.length >= 2 && cells[0].toLowerCase() === 'module' && cells[1].toLowerCase() === 'verdict') return;
    const id = (cells[0] ?? '').split(/\s+/)[0] ?? '';
    const word = (cells[1] ?? '').toLowerCase();
    const verdict: Verdict | null = word === 'changed' || word === 'unchanged' || word === '?' ? word : null;
    const row: ImpactRow = { line, raw: t, module: cells[0] ?? '', id, verdict: cells.length === 3 ? verdict : null, reason: cells[2] ?? '', cells: cells.length };
    if (cells.length !== 3) problems.push({ line, reason: `a row has three cells, this one has ${cells.length}` });
    else if (!id) problems.push({ line, reason: 'the module cell is empty' });
    else if (verdict === null) problems.push({ line, reason: `the verdict is "${cells[1]}", not changed, unchanged or ?` });
    else if (seen.has(id)) problems.push({ line, reason: `two rows for ${id}` });
    else seen.add(id);
    rows.push({ ...row, id });
  });
  return { rows, problems };
}

/** The ids of the rows that parsed cleanly and are the first for their module: the ones the rules judge. */
function judgedRows(p: ParsedImpact): ImpactRow[] {
  const bad = new Set(p.problems.map(x => x.line));
  return p.rows.filter(r => !bad.has(r.line));
}

export const renderImpact = (rows: Array<{ module: string; verdict: Verdict; reason: string }>): string =>
  `${[TITLE, '', SENTENCE, '', ...HEADER, ...rows.map(r => `| ${r.module} | ${r.verdict} | ${r.reason} |`.replace(/ {2}\|$/, ' |'))].join('\n')}\n`;

export interface Merged { text: string; count: number; withoutVerdict: number; dropped: string[] }

/** Keep the verdict of every module still touched, add `?` for a new one, drop the rest, in map order. */
export function mergeImpact(existing: string | null, touched: Touched[]): Merged {
  const parsed = existing === null ? { rows: [], problems: [] } : parseImpact(existing);
  const kept = new Map(judgedRows(parsed).map(r => [r.id, r]));
  const wanted = new Set(touched.map(t => t.module.id));
  const dropped = [
    ...judgedRows(parsed).filter(r => !wanted.has(r.id)).map(r => `dropped ${r.module}: the change no longer touches it`),
    ...parsed.problems.map(p => `dropped line ${p.line}: ${p.reason}`),
  ];
  const rows = touched.map(t => {
    const old = kept.get(t.module.id);
    return { module: label(t.module), verdict: (old?.verdict ?? '?') as Verdict, reason: old?.reason ?? '' };
  });
  return { text: renderImpact(rows), count: rows.length, withoutVerdict: rows.filter(r => r.verdict === '?').length, dropped };
}

const recordPath = (o: Pick<Opened, 'dir'>): string => join(o.dir, IMPACT_FILE);
const readRecord = (o: Pick<Opened, 'dir'>): string | null => (existsSync(recordPath(o)) ? readFileSync(recordPath(o), 'utf-8') : null);

/** The diff paths of the packet: committed, merge base to head, relative to the work folder. */
export function packetPaths(o: Opened): string[] {
  const d = packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet);
  return changedPaths(o.project.workDir, d.range.base, d.range.head);
}

// ---------- the write command ----------

export const WRITE_FIX = 'kg change modules --diff --write';

/** `kg change modules --diff --write`: lines for the person and the exit code. Writes nothing when it refuses or has nothing to say. */
export function writeImpact(o: Opened): { exitCode: number; lines: string[] } {
  if (!impactOn(o.settings)) return { exitCode: 0, lines: ['module verdicts are off (modules.impact)'] };
  const workDir = o.project.workDir;
  const configured = configuredFolders(o.settings);
  const edits = uncommittedMapEdits(workDir, configured);
  if (edits.length) return { exitCode: 1, lines: edits.map(p => `the module map has an uncommitted edit: ${p} | fix: commit it, then ${WRITE_FIX}`) };
  const mods = readModules(workDir, architectDocFolders(workDir, configured));
  if (mods.length === 0) return { exitCode: 0, lines: ['no module map'] };
  const touched = touchedModules(mods, packetPaths(o));
  const existing = readRecord(o);
  if (touched.length === 0 && (existing === null || parseImpact(existing).rows.length === 0)) return { exitCode: 0, lines: ['modules.md: 0 modules'] };
  const m = mergeImpact(existing, touched);
  writeFileSync(recordPath(o), m.text);
  return { exitCode: 0, lines: [...m.dropped, `modules.md: ${m.count} modules, ${m.withoutVerdict} without a verdict`, recordPath(o)] };
}

// ---------- the lint faults ----------

const J = (rule: string, file: string, reason: string, fix: string, extra: Partial<Violation> = {}): Violation => ({ rule, file, reason, fix, ...extra });

/** J1 to J6 for the diff `paths` of the packet `o`; [] when the switch is off. */
export function impactViolations(o: Opened, paths: string[]): Violation[] {
  if (!impactOn(o.settings)) return [];
  const workDir = o.project.workDir;
  const configured = configuredFolders(o.settings);
  const v: Violation[] = [];
  for (const p of uncommittedMapEdits(workDir, configured)) v.push(J('J6', p, 'the module map has an uncommitted edit', `commit it, then ${WRITE_FIX}`));
  const mods = readModules(workDir, architectDocFolders(workDir, configured));
  if (mods.length === 0) return v;
  const touched = touchedModules(mods, paths);
  const text = readRecord(o);
  const parsed = text === null ? { rows: [], problems: [] } : parseImpact(text);
  for (const p of parsed.problems) {
    v.push(J('J5', IMPACT_FILE, p.reason, 'write the row as | <id> <name> | changed or unchanged | <reason> |', { line: p.line }));
  }
  const judged = new Map(judgedRows(parsed).map(r => [r.id, r]));
  const mentioned = new Set(parsed.rows.map(r => r.id));
  for (const t of touched) {
    const id = t.module.id;
    const row = judged.get(id);
    if (!row) {
      if (mentioned.has(id)) continue; // a row for it exists but does not parse: J5 has it
      v.push(J('J1', IMPACT_FILE, `${label(t.module)} is touched by the change (${t.paths[0]}) and has no verdict`, `${WRITE_FIX}, then write changed or unchanged with a reason in its row`, { item: id }));
    } else if (row.verdict === '?') {
      v.push(J('J1', IMPACT_FILE, `${label(t.module)} is touched by the change (${t.paths[0]}) and has no verdict`, `${WRITE_FIX}, then write changed or unchanged with a reason in its row`, { item: id }));
    } else if (row.verdict === 'changed' && !t.docsTouched) {
      v.push(J('J2', IMPACT_FILE, `marked changed, but the change holds no file of ${t.docsDir}`, "update the module's docs in that folder, or mark it unchanged with a reason", { item: id }));
    } else if (row.verdict === 'unchanged' && !row.reason) {
      v.push(J('J3', IMPACT_FILE, 'marked unchanged with no reason', "write why the module's purpose, limits, contract, diagrams and decisions still hold", { item: id }));
    }
  }
  const known = new Set(mods.map(m => m.id));
  const touchedIds = new Set(touched.map(t => t.module.id));
  for (const r of judgedRows(parsed)) {
    if (touchedIds.has(r.id)) continue;
    v.push(J('J4', IMPACT_FILE, known.has(r.id) ? `the change does not touch ${r.id}` : `names ${r.id}, which the module map does not hold`, WRITE_FIX, { item: r.id }));
  }
  return v;
}

// ---------- the validator's question and the change body ----------

/** What of the validation prompt's output block the answer line names: the issues heading and the severity words come from the template, not from this file. */
interface IssuesDecl { issues?: { heading: string; severities: { key: string; word: string }[] } }

/** The module-verdict line of the answer form (number `n`, 5 unless an attached-file line comes first): a wrong unchanged is the `high` severity, a wrong changed the `medium` one. */
export function verdictAnswerLine(out: IssuesDecl | undefined, n = 5): string {
  const word = (key: string): string => out?.issues?.severities.find(s => s.key === key)?.word ?? key;
  const heading = (out?.issues?.heading ?? 'the issues list').replace(/^#+\s*/, '');
  return `${n}. For each module verdict, read the module's card, its contract file and its decisions folder in your working folder, then the diff. Report an unchanged verdict that the change makes untrue (it alters what the card, the contract, a diagram or a decision says) as [${word('high')}] under ${heading}, naming the module; report a changed verdict whose docs edit does not describe the code change as [${word('medium')}].`;
}

/** The fact lines for the validator (after `scope`), [] when the switch is off or the change touches no module. */
export function impactFacts(o: Opened, paths: string[]): string[] {
  if (!impactOn(o.settings)) return [];
  const workDir = o.project.workDir;
  const mods = readModules(workDir, architectDocFolders(workDir, configuredFolders(o.settings)));
  const touched = touchedModules(mods, paths);
  if (touched.length === 0) return [];
  const text = readRecord(o);
  const rows = text === null ? [] : parseImpact(text).rows;
  return [
    "- module verdicts (modules.md, the implementer's claims; judge each):",
    ...touched.map(t => `  - ${rows.find(r => r.id === t.module.id)?.raw ?? `${label(t.module)}: verdict: none`}; card: ${moduleCard(t.module).split('\n').join(' / ')}`),
  ];
}

/** The `## Module impact` block of the change body, '' when the switch is off or the record holds no row. */
export function impactBlock(o: Opened): string {
  if (!impactOn(o.settings)) return '';
  const workDir = o.project.workDir;
  if (readModules(workDir, architectDocFolders(workDir, configuredFolders(o.settings))).length === 0) return ''; // no module map: no module text
  const text = readRecord(o);
  const rows = text === null ? [] : parseImpact(text).rows;
  return rows.length === 0 ? '' : ['## Module impact', '', ...HEADER, ...rows.map(r => r.raw)].join('\n');
}

/** The packetHash line for the record, '' when it does not exist (a packet without it hashes as before). */
export function impactHashText(dir: string): string | null {
  const path = join(dir, IMPACT_FILE);
  if (!existsSync(path)) return null;
  const kept = readFileSync(path, 'utf-8').replace(/\r\n/g, '\n').split('\n');
  while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
  return kept.join('\n');
}
