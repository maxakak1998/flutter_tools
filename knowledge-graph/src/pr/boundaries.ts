/**
 * Architecture gate 2, boundaries (Epic knowle-kj87o8r): code that changes how modules depend on each other fails until
 * the architecture docs say so too. Generic: the KG parses no language and builds no graph. A project supplies its import
 * graph as JSON (setting `modules.import_graph`); each module's contract.yaml lists `depends_on` lines; a two-way ratchet
 * file `<docs folder>-boundaries-baseline.json` holds the mismatches accepted at adoption.
 * Rules: D1 import with no depends_on line, D2 depends_on import line with no import, D3 graph missing, unreadable or
 * stale, D4 baseline line that no longer occurs, D5 baseline line added since the starting point, D6 bad depends_on
 * line, D7 bad baseline file or line. Nothing here runs the setting's command: a fault only names it.
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { isAbsolute, join, relative, resolve } from 'path';
import { globMatch, mapPaths, ownsPath, readModules, type ModuleInfo } from './modules.js';

export const TRANSPORTS = ['import', 'rpc', 'cli', 'file'] as const;
export type Transport = (typeof TRANSPORTS)[number];
export interface DepItem { to: string; transport: Transport; line: number }
/** `modules` holds module keys (`<folder>|<id>`): the modules a fault names, for the lint's touched-module scope. */
export interface Fault { rule: string; file: string; line?: number; reason: string; fix?: string; modules: string[]; /** D1 and D2: the module pair, as a baseline line names it */ pair?: [string, string] }
export interface GraphSetting { path: string; command?: string }
export interface Graph { include: string[]; files: Record<string, { sha256: string; imports: string[] }> }

const nameCommand = (s: GraphSetting): string => (s.command ? `run ${s.command}` : `write ${s.path}`);
const outside = (p: string): boolean => p.startsWith('..') || isAbsolute(p);
const keyOf = (folder: string, id: string): string => `${folder}|${id}`;

/** The `depends_on:` block of one contract.yaml (a line reader, no YAML library). Items: `  - {to: M02, transport: import}`. */
export function readDependsOn(text: string, file: string, ownId: string, knownIds: Set<string>): { items: DepItem[]; faults: Fault[] } {
  const lines = text.split('\n');
  const start = lines.findIndex(l => /^depends_on:/.test(l));
  const items: DepItem[] = [];
  const faults: Fault[] = [];
  if (start === -1 || /\[\s*\]/.test(lines[start])) return { items, faults };
  const seen = new Set<string>();
  for (let i = start + 1; i < lines.length; i++) {
    const m = /^\s+-\s+(.*?)\s*$/.exec(lines[i]);
    if (!m) break;
    const line = i + 1;
    const fault = (reason: string): void => { faults.push({ rule: 'D6', file, line, reason, modules: [], fix: 'write it as `  - {to: <module id>, transport: import|rpc|cli|file}`' }); };
    const flow = /^\{(.*)\}$/.exec(m[1]);
    const kv: Record<string, string> = {};
    if (flow) for (const part of flow[1].split(',')) {
      const p = /^\s*([a-z_]+)\s*:\s*"?([^"]*?)"?\s*$/.exec(part);
      if (p) kv[p[1]] = p[2];
    }
    if (!flow || !kv.to || !kv.transport || Object.keys(kv).some(k => k !== 'to' && k !== 'transport')) { fault(`depends_on item is malformed: ${m[1]}`); continue; }
    if (!(TRANSPORTS as readonly string[]).includes(kv.transport)) { fault(`depends_on ${kv.to}: transport "${kv.transport}" is not one of ${TRANSPORTS.join(', ')}`); continue; }
    if (kv.to === ownId) { fault(`depends_on names the module itself (${kv.to})`); continue; }
    if (!knownIds.has(kv.to)) { fault(`depends_on names an unknown module ${kv.to}`); continue; }
    const pair = `${kv.to}|${kv.transport}`;
    if (seen.has(pair)) { fault(`depends_on repeats ${kv.to} (${kv.transport})`); continue; }
    seen.add(pair);
    items.push({ to: kv.to, transport: kv.transport as Transport, line });
  }
  return { items, faults };
}

function d3(reason: string, setting: GraphSetting): Fault { return { rule: 'D3', file: setting.path, reason, modules: [] }; }

/** The import graph JSON: `{version: 1, include: [globs], files: {path: {sha256, imports: [paths]}}}`. */
export function readGraph(root: string, setting: GraphSetting): { graph: Graph | null; faults: Fault[] } {
  const abs = resolve(root, setting.path);
  if (outside(relative(root, abs))) return { graph: null, faults: [d3(`import graph ${setting.path} is unreadable: the path is outside the project folder`, setting)] };
  if (!existsSync(abs)) return { graph: null, faults: [d3(`import graph ${setting.path} is missing: ${nameCommand(setting)}`, setting)] };
  const bad = (why: string): { graph: null; faults: Fault[] } => ({ graph: null, faults: [d3(`import graph ${setting.path} is unreadable: ${why}`, setting)] });
  let v: any;
  try { v = JSON.parse(readFileSync(abs, 'utf-8')); } catch (e) { return bad((e as Error).message); }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('not a JSON object');
  if (v.version !== 1) return bad(`version ${JSON.stringify(v.version)} is not 1`);
  if (!Array.isArray(v.include) || v.include.length === 0 || !v.include.every((g: unknown) => typeof g === 'string')) return bad('include must be a non-empty list of globs');
  if (typeof v.files !== 'object' || v.files === null || Array.isArray(v.files)) return bad('files must be an object');
  for (const [p, f] of Object.entries<any>(v.files)) {
    if (typeof f !== 'object' || f === null || typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) return bad(`${p}: sha256 must be 64 hex characters`);
    if (!Array.isArray(f.imports) || !f.imports.every((i: unknown) => typeof i === 'string')) return bad(`${p}: imports must be a list of paths`);
  }
  return { graph: { include: v.include, files: v.files }, faults: [] };
}

const listed = (paths: string[]): string => (paths.length <= 5 ? paths.join(', ') : `${paths.slice(0, 5).join(', ')} and ${paths.length - 5} more`);

/** Stale graph: a listed file whose bytes changed or is gone, and a file matching `include` that the graph does not list. One D3 line per cause. */
export function graphFreshness(root: string, graph: Graph, setting: GraphSetting, candidates: string[]): Fault[] {
  const changed: string[] = [];
  const gone: string[] = [];
  for (const p of Object.keys(graph.files).sort()) {
    if (outside(p)) continue;
    const abs = join(root, p);
    if (!existsSync(abs)) { gone.push(p); continue; }
    if (createHash('sha256').update(readFileSync(abs)).digest('hex') !== graph.files[p].sha256) changed.push(p);
  }
  const unlisted = [...new Set(candidates)].sort().filter(p => !outside(p) && !(p in graph.files) && graph.include.some(g => globMatch(g, p)) && existsSync(join(root, p)));
  const out: Fault[] = [];
  const stale = (n: number, what: string, paths: string[]): void => { out.push(d3(`import graph ${setting.path} is stale: ${n} files ${what} (${listed(paths)}): ${nameCommand(setting)}`, setting)); };
  if (changed.length) stale(changed.length, 'changed since the graph was written', changed);
  if (gone.length) stale(gone.length, 'are gone', gone);
  if (unlisted.length) stale(unlisted.length, 'match include but are not in the graph', unlisted);
  return out;
}

interface BaselineLine { rule: 'D1' | 'D2'; from: string; to: string; reason: string; line: number }
const lineId = (rule: string, from: string, to: string): string => `${rule} ${from} ${to}`;
/**
 * The baseline of a docs folder sits BESIDE it (`docs/architect` -> `docs/architect-boundaries-baseline.json`): the
 * architect-docs checker (S3) allows only its own entries inside the folder, so a file inside would be a new violation.
 */
export const baselinePathOf = (folder: string): string => `${folder}-boundaries-baseline.json`;

/** Parse a baseline file: valid lines and D7 faults (a bad line accepts nothing). `ids` = the folder's module ids. */
function readBaseline(text: string, file: string, ids: Set<string>): { lines: BaselineLine[]; faults: Fault[] } {
  const faults: Fault[] = [];
  const d7 = (reason: string, line?: number): void => { faults.push({ rule: 'D7', file, line, reason, modules: [] }); };
  let v: any;
  try { v = JSON.parse(text); } catch (e) { d7(`baseline ${file} is not valid JSON: ${(e as Error).message}`); return { lines: [], faults }; }
  if (typeof v !== 'object' || v === null || v.version !== 1) { d7(`baseline ${file} has another version (need 1)`); return { lines: [], faults }; }
  if (!Array.isArray(v.accepted)) { d7(`baseline ${file}: accepted must be a list`); return { lines: [], faults }; }
  const rows = text.split('\n').map((l, i) => ({ l, n: i + 1 })).filter(x => /^\s*\{\s*"rule"/.test(x.l));
  const lines: BaselineLine[] = [];
  const seen = new Set<string>();
  v.accepted.forEach((a: any, i: number) => {
    const n = rows.length === v.accepted.length ? rows[i].n : undefined;
    if (typeof a !== 'object' || a === null || (a.rule !== 'D1' && a.rule !== 'D2')) { d7(`baseline line ${i + 1}: rule must be D1 or D2`, n); return; }
    if (typeof a.from !== 'string' || typeof a.to !== 'string' || !ids.has(a.from) || !ids.has(a.to)) { d7(`baseline line ${a.rule} ${a.from} -> ${a.to}: unknown module`, n); return; }
    const id = lineId(a.rule, a.from, a.to);
    if (seen.has(id)) { d7(`baseline line ${a.rule} ${a.from} -> ${a.to} is repeated`, n); return; }
    seen.add(id);
    lines.push({ rule: a.rule, from: a.from, to: a.to, reason: typeof a.reason === 'string' ? a.reason : '', line: n ?? 0 });
  });
  return { lines, faults };
}

export interface FolderRun { folder: string; baselinePath: string; baselineExists: boolean; modules: ModuleInfo[]; d4: BaselineLine[]; lines: BaselineLine[]; raw: Array<{ rule: 'D1' | 'D2'; from: string; to: string }> }
export interface BoundaryRun { faults: Fault[]; info: string[]; folders: FolderRun[]; /** a D3, D6 or D7 stands: the baseline is not written or shrunk */ blocking: boolean }
export interface RunOptions {
  root: string; folders: string[]; setting: GraphSetting;
  /** Paths to judge for unlisted `include` files (lint: committed changed paths; check mode: tracked files). */
  candidates: string[];
  /** A file at the starting point (project-relative), or null when it has none. */
  baseText: (path: string) => string | null;
  /** Lint scope: the paths changed since the starting point. Absent = check mode (every module). */
  changed?: string[];
}

/** Module-to-module import directions per docs folder (`folder` -> "A|B" -> first example), and the two skip counts. */
export function moduleEdges(perFolder: Array<{ folder: string; modules: ModuleInfo[] }>, graph: Graph): { edges: Map<string, Map<string, { f: string; t: string }>>; noModule: number; crossFolder: number } {
  let noModule = 0;
  let crossFolder = 0;
  const edges = new Map<string, Map<string, { f: string; t: string }>>();
  for (const f of Object.keys(graph.files).sort()) {
    for (const t of [...graph.files[f].imports].sort()) {
      const owners = (p: string): Map<string, ModuleInfo[]> => new Map(perFolder.map(pf => [pf.folder, outside(p) ? [] : pf.modules.filter(m => ownsPath(m, p))]));
      const of = owners(f);
      const ot = owners(t);
      const owned = (m: Map<string, ModuleInfo[]>): boolean => [...m.values()].some(x => x.length > 0);
      if (!owned(of) || !owned(ot)) { noModule++; continue; }
      let counted = false;
      for (const { folder } of perFolder) {
        const a = of.get(folder)!;
        const b = ot.get(folder)!;
        if (a.length && b.length) counted = true;
        for (const A of a) for (const B of b) {
          if (A.id === B.id) continue;
          const m = edges.get(folder) ?? new Map();
          edges.set(folder, m);
          const k = `${A.id}|${B.id}`;
          if (!m.has(k)) m.set(k, { f, t });
        }
      }
      if (!counted) crossFolder++;
    }
  }
  return { edges, noModule, crossFolder };
}

const baselineKey = (l: { rule: string; from: string; to: string }): string => lineId(l.rule, l.from, l.to);

export function runBoundaries(o: RunOptions): BoundaryRun {
  const faults: Fault[] = [];
  const info: string[] = [];
  const perFolder = o.folders.map(folder => ({ folder, modules: readModules(o.root, [folder]) })).filter(f => f.modules.length > 0);
  // contracts: D6 and the import lines
  const deps = new Map<string, DepItem[]>();
  for (const { folder, modules } of perFolder) {
    const ids = new Set(modules.map(m => m.id));
    for (const m of modules) {
      const p = join(o.root, m.contractYaml);
      const r = readDependsOn(existsSync(p) ? readFileSync(p, 'utf-8') : '', m.contractYaml, m.id, ids);
      for (const f of r.faults) faults.push({ ...f, modules: [keyOf(folder, m.id)] });
      deps.set(keyOf(folder, m.id), r.items);
    }
  }
  // baseline files: D7
  const baselines = new Map<string, { exists: boolean; lines: BaselineLine[] }>();
  for (const { folder, modules } of perFolder) {
    const file = join(o.root, baselinePathOf(folder));
    if (!existsSync(file)) { baselines.set(folder, { exists: false, lines: [] }); continue; }
    const r = readBaseline(readFileSync(file, 'utf-8'), baselinePathOf(folder), new Set(modules.map(m => m.id)));
    faults.push(...r.faults);
    baselines.set(folder, { exists: true, lines: r.lines });
  }
  // the graph: D3
  const g = readGraph(o.root, o.setting);
  faults.push(...g.faults);
  if (g.graph) faults.push(...graphFreshness(o.root, g.graph, o.setting, o.candidates));
  const blocking = faults.some(f => f.rule === 'D3' || f.rule === 'D6' || f.rule === 'D7');
  const folderRuns: FolderRun[] = perFolder.map(f => ({ folder: f.folder, baselinePath: baselinePathOf(f.folder), baselineExists: baselines.get(f.folder)!.exists, modules: f.modules, d4: [], lines: baselines.get(f.folder)!.lines, raw: [] }));
  if (!g.graph || faults.some(f => f.rule === 'D3')) return { faults: scope(o, perFolder, faults), info, folders: folderRuns, blocking };

  // module dependencies per docs folder
  const { edges, noModule, crossFolder } = moduleEdges(perFolder, g.graph);
  if (noModule) info.push(`info: boundaries: ${noModule} imports skipped: a file has no module (gate 1 reports it)`);
  if (crossFolder) info.push(`info: boundaries: ${crossFolder} imports skipped: the two files are in different docs folders`);

  let accepted = 0;
  for (const fr of folderRuns) {
    const found: Fault[] = [];
    const edge = edges.get(fr.folder) ?? new Map();
    const byId = new Map(fr.modules.map(m => [m.id, m]));
    for (const [k, ex] of [...edge.entries()].sort()) {
      const [A, B] = k.split('|');
      if (!(deps.get(keyOf(fr.folder, A)) ?? []).some(d => d.to === B && d.transport === 'import')) {
        found.push({ rule: 'D1', file: byId.get(A)!.contractYaml, reason: `${A} imports ${B}, not in the ${A} depends_on list (${ex.f} -> ${ex.t})`, fix: `add \`  - {to: ${B}, transport: import}\` to depends_on in ${byId.get(A)!.contractYaml}, or remove the import`, modules: [keyOf(fr.folder, A), keyOf(fr.folder, B)], pair: [A, B] });
        fr.raw.push({ rule: 'D1', from: A, to: B });
      }
    }
    for (const m of fr.modules) {
      for (const d of deps.get(keyOf(fr.folder, m.id)) ?? []) {
        if (d.transport !== 'import' || edge.has(`${m.id}|${d.to}`)) continue;
        found.push({ rule: 'D2', file: m.contractYaml, line: d.line, reason: `${m.id} depends_on ${d.to} (import), no import in the code`, fix: `remove the line from ${m.contractYaml} or add the import`, modules: [keyOf(fr.folder, m.id), keyOf(fr.folder, d.to)], pair: [m.id, d.to] });
        fr.raw.push({ rule: 'D2', from: m.id, to: d.to });
      }
    }
    const have = new Set(fr.lines.map(baselineKey));
    for (const f of found) {
      if (have.has(lineId(f.rule, f.pair![0], f.pair![1]))) accepted++; else faults.push(f);
    }
    const occurring = new Set(found.map(f => lineId(f.rule, f.pair![0], f.pair![1])));
    for (const l of fr.lines) {
      const mods = [keyOf(fr.folder, l.from), keyOf(fr.folder, l.to)];
      if (!occurring.has(baselineKey(l))) {
        fr.d4.push(l);
        faults.push({ rule: 'D4', file: fr.baselinePath, line: l.line || undefined, reason: `baseline line ${l.rule} ${l.from} -> ${l.to} no longer occurs: remove it (kg change modules --check --shrink-baseline)`, modules: mods });
      }
    }
    // D5: a line the starting point's file does not have (no file there: adoption, no D5)
    const baseTxt = o.baseText(fr.baselinePath);
    if (baseTxt !== null) {
      const before = new Set(readBaseline(baseTxt, fr.baselinePath, new Set(fr.modules.map(m => m.id))).lines.map(baselineKey));
      for (const l of fr.lines.filter(x => !before.has(baselineKey(x)))) {
        const advice = l.rule === 'D1' ? `declare it in ${l.from}'s depends_on or remove the import` : `remove the line from ${l.from}'s depends_on or add the import`;
        faults.push({ rule: 'D5', file: fr.baselinePath, line: l.line || undefined, reason: `baseline line ${l.rule} ${l.from} -> ${l.to} was added: ${advice}`, modules: [keyOf(fr.folder, l.from), keyOf(fr.folder, l.to)] });
      }
    }
  }
  if (accepted) info.push(`info: boundaries: ${accepted} faults accepted by the baseline`);
  return { faults: scope(o, perFolder, faults), info, folders: folderRuns, blocking };
}

/** Lint scope: D1, D2, D4 and D5 only for touched modules; D3, D6 and D7 whatever the change touches. */
function scope(o: RunOptions, perFolder: Array<{ folder: string; modules: ModuleInfo[] }>, faults: Fault[]): Fault[] {
  if (!o.changed) return faults;
  const touched = new Set<string>();
  const changed = new Set(o.changed);
  for (const { folder, modules } of perFolder) {
    const mapped = mapPaths(modules, o.changed).modules;
    for (const x of mapped) touched.add(keyOf(folder, x.module.id));
    for (const m of modules) if (changed.has(m.moduleYaml) || changed.has(m.contractYaml)) touched.add(keyOf(folder, m.id));
    // a changed baseline line touches the modules it names (added or removed since the starting point)
    const path = baselinePathOf(folder);
    if (changed.has(path)) {
      const ids = new Set(modules.map(m => m.id));
      const read = (t: string | null): BaselineLine[] => (t === null ? [] : readBaseline(t, path, ids).lines);
      const nowText = existsSync(join(o.root, path)) ? readFileSync(join(o.root, path), 'utf-8') : null;
      const now = read(nowText);
      const was = read(o.baseText(path));
      const a = new Set(now.map(baselineKey));
      const b = new Set(was.map(baselineKey));
      for (const l of [...now.filter(x => !b.has(baselineKey(x))), ...was.filter(x => !a.has(baselineKey(x)))]) { touched.add(keyOf(folder, l.from)); touched.add(keyOf(folder, l.to)); }
    }
  }
  return faults.filter(f => !['D1', 'D2', 'D4', 'D5'].includes(f.rule) || f.modules.some(k => touched.has(k)));
}

const render = (lines: Array<{ rule: string; from: string; to: string; reason: string }>): string =>
  `{"version": 1, "accepted": [\n${lines.map(l => `  ${JSON.stringify({ rule: l.rule, from: l.from, to: l.to, reason: l.reason }).replace(/^\{"rule":"(\w+)","from":"([^"]*)","to":"([^"]*)","reason":/, '{"rule": "$1", "from": "$2", "to": "$3", "reason": ')}`).join(',\n')}${lines.length ? '\n' : ''}]}\n`;

const sortLines = <T extends { rule: string; from: string; to: string }>(a: T[]): T[] =>
  [...a].sort((x, y) => (x.rule + '\0' + x.from + '\0' + x.to).localeCompare(y.rule + '\0' + y.from + '\0' + y.to));

/** `--write-baseline`: every current D1 and D2, only when no folder has the file yet. Returns `error` when refused. */
export function writeBaselines(root: string, run: BoundaryRun, date: string): { error?: string; written: string[] } {
  if (run.blocking) return { error: 'cannot write the baseline while D3, D6 or D7 faults stand', written: [] };
  if (run.folders.some(f => f.baselineExists)) return { error: 'baseline exists: it may only shrink', written: [] };
  const written: string[] = [];
  for (const f of run.folders) {
    writeFileSync(join(root, f.baselinePath), render(sortLines(f.raw).map(r => ({ ...r, reason: `not in the docs at adoption ${date}` }))));
    written.push(f.baselinePath);
  }
  return { written };
}

/** `--shrink-baseline`: rewrite each file without its D4 lines. */
export function shrinkBaselines(root: string, run: BoundaryRun): { error?: string; written: string[] } {
  if (run.blocking) return { error: 'cannot shrink the baseline while D3, D6 or D7 faults stand', written: [] };
  const written: string[] = [];
  for (const f of run.folders) {
    if (!f.baselineExists || f.d4.length === 0) continue;
    const drop = new Set(f.d4.map(baselineKey));
    writeFileSync(join(root, f.baselinePath), render(sortLines(f.lines.filter(l => !drop.has(baselineKey(l))))));
    written.push(f.baselinePath);
  }
  return { written };
}
