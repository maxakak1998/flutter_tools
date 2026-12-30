/**
 * Template sets as data (spec 6): load a set folder, the declaration vocabulary, the
 * lookup rule K1 and the template checks (T1 here; T2-T5, T8 in checkTemplateSet;
 * T6 is added with the linter). Neutral seam module (spec 1B): no template text here.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { canonicalJson, git, sha256Hex } from './diff-hash.js';
import { splitRow } from './roles-parse.js';

export interface ListDecl { marker: 'bullet' | 'checkbox'; id_prefix: string; serves?: string[]; id_scope?: 'phase' }
export interface PartDecl { role: string; line_prefix?: string; required?: boolean; list?: ListDecl }
export interface ColumnDecl { role: string; header: string }
export interface TableDecl { columns: ColumnDecl[]; status_words?: Record<string, string>; rows_for?: string[] }
/** How `kg pr export` writes one evidence file into the PR/MR body (PR_BODY roles): one format per kind, `{placeholders}` filled from the file. */
export interface EmbedsDecl { image: string; video: string; text: string; link: string }
/** The form of a source at the end of a claiming sentence: `prefix` kind `:` value (parts joined by `separator`) `suffix`. */
export interface SourcesDecl { prefix: string; suffix: string; separator: string; kinds: string[] }
export interface RoleSection {
  role: string; key?: string; heading: string; required: boolean;
  /** Every sentence of this section that states a number must end in a source (see RolesFile.sources). */
  sourced?: boolean;
  list?: ListDecl; repeat?: boolean; min?: number; parts?: PartDecl[]; table?: TableDecl; none_text?: string;
}
export interface OutputDecl {
  verdict?: { heading: string; line_prefix: string; words: Record<string, string> };
  /** `places` switches on the place check of passed requirements (verdict.ts); its capture words stand in the step prompt (T2). */
  requirement_table?: { heading: string; columns: ColumnDecl[]; result_words: Record<string, string>; places?: { capture_words: string } };
  /** The optional section where a re-review answers each earlier finding (P-number) with one of three words. */
  earlier?: { heading: string; words: Record<string, string>; optional?: boolean };
  issues?: { heading: string; severities: { key: string; word: string; blocking: boolean }[]; fields: { role: string; line_prefix: string }[]; none_text?: string };
  missing_evidence?: { heading: string; none_text?: string };
  summary?: { heading: string };
  /**
   * Switches on the first run that lists the effects, and the table of the answer that judges them (effects.ts). The last cell
   * of a row is the verdict: one of `words`, or, in the older form, `none_word` for not broken and free words for broken.
   */
  effects?: { heading: string; columns: ColumnDecl[]; none_word?: string; words?: { holds: string; breaks: string } };
}
export interface RolesFile {
  file: string; title?: { line: string }; section_order?: 'declared' | 'any';
  /** The source form the `sourced` sections are checked against. */
  sources?: SourcesDecl;
  sections?: RoleSection[]; slots?: Record<string, string>; output?: OutputDecl;
  /** PR_BODY only: how each evidence file is written into the body, and the most text characters inlined per file. */
  embeds?: EmbedsDecl; text_limit?: number;
  /**
   * PR_BODY only, the `packet_files` slot: `packet_block` (a collapsed block per packet file: {label} {fence} {content}), `packet_line` (one list
   * line per file for a host that gets them attached: {label} {file}), `packet_labels` (a label per file of the set; the bead's may hold {ref}),
   * and `github_limit` (the size above which `kg pr export` prints an info line; it never refuses for size).
   */
  packet_block?: string; packet_line?: string; packet_labels?: Record<string, string>; github_limit?: number;
}
export interface SetJson {
  name: string; version: number; files: string[]; step_prompts: Record<string, string>;
  validation_file: string; modes?: Record<string, string[]>; bead: string;
  /** Optional folder (inside the set folder) holding a short pre-filled text per file (U4b). */
  short_dir?: string;
  /** Optional file of the set that is not a packet slot: the text `kg pr export` renders as the PR/MR body (its roles declare slots and embeds). */
  pr_body?: string;
  /** Optional file of the set that is not a packet slot: the written account (ACCOUNT): `kg pr new` writes it into the packet, `kg pr lint --complete` checks it, the PR/MR body starts with it. */
  account?: string;
}
export interface TemplateSet {
  dir: string; source: 'project' | 'shipped'; set: SetJson;
  roles: Record<string, RolesFile>; texts: Record<string, string>;
  /** The short pre-filled texts, one per file of the set; absent when set.json has no short_dir. */
  shortTexts?: Record<string, string>;
  /** Why the short texts were dropped at load (never a K1; `kg pr templates check` reports them). */
  shortProblems?: TemplateProblem[];
}
export interface TemplateProblem { rule: string; file: string; reason: string }

export const formatProblem = (p: TemplateProblem): string => `${p.rule} ${p.file}: ${p.reason}`;

export const PROJECT_TEMPLATES_REL = '.knowledge-graph/pr-templates';
const SET_FILE = 'set.json';
const ROLES_SUFFIX = '.roles.json';
const TEXT_SUFFIX = '.md';

export function shippedTemplatesDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, 'assets', 'templates'), join(here, '..', '..', 'assets', 'pr', 'templates')];
  return candidates.find(c => existsSync(c)) ?? candidates[1];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Load a set folder as it is. T1 problems make `set` null. */
export function loadTemplateSet(dir: string, source: 'project' | 'shipped'): { set: TemplateSet | null; problems: TemplateProblem[] } {
  const problems: TemplateProblem[] = [];
  const t1 = (file: string, reason: string) => problems.push({ rule: 'T1', file, reason });
  if (!existsSync(join(dir, SET_FILE))) { t1(SET_FILE, `does not exist in ${dir}`); return { set: null, problems }; }
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(join(dir, SET_FILE), 'utf-8')); } catch (e) { t1(SET_FILE, `does not parse: ${(e as Error).message}`); return { set: null, problems }; }
  if (!isObj(raw)) { t1(SET_FILE, 'is not a JSON object'); return { set: null, problems }; }
  for (const k of ['name', 'version', 'files', 'step_prompts', 'validation_file', 'bead']) {
    if (!(k in raw)) t1(SET_FILE, `key ${k} is missing`);
  }
  if (problems.length) return { set: null, problems };
  const set = raw as unknown as SetJson;
  const names = [...set.files, ...Object.values(set.step_prompts), ...(set.pr_body ? [set.pr_body] : []), ...(set.account ? [set.account] : [])];
  const roles: Record<string, RolesFile> = {};
  const texts: Record<string, string> = {};
  for (const name of names) {
    const md = `${name}${TEXT_SUFFIX}`;
    const rj = `${name}${ROLES_SUFFIX}`;
    if (!existsSync(join(dir, md))) t1(SET_FILE, `${md} is missing`);
    else texts[name] = readFileSync(join(dir, md), 'utf-8').replace(/\r\n/g, '\n');
    if (!existsSync(join(dir, rj))) { t1(SET_FILE, `${rj} is missing`); continue; }
    try {
      const r = JSON.parse(readFileSync(join(dir, rj), 'utf-8')) as RolesFile;
      if (r.file !== name) t1(rj, `"file" is ${JSON.stringify(r.file)}, expected ${JSON.stringify(name)}`);
      roles[name] = r;
    } catch (e) { t1(rj, `does not parse: ${(e as Error).message}`); }
  }
  const expected = new Set([SET_FILE, ...names.flatMap(nm => [`${nm}${TEXT_SUFFIX}`, `${nm}${ROLES_SUFFIX}`])]);
  for (const f of readdirSync(dir)) {
    if (statSync(join(dir, f)).isFile() && !expected.has(f)) t1(SET_FILE, `${f} is not part of the set`);
  }
  if (problems.length) return { set: null, problems };
  // The short texts never null the set (that would be a K1 and switch the gate off): a broken short_dir drops them, with problems kept on the set.
  const shortProblems: TemplateProblem[] = [];
  let shortTexts: Record<string, string> | undefined;
  if (set.short_dir !== undefined) {
    const bad = (reason: string) => shortProblems.push({ rule: 'T1', file: SET_FILE, reason });
    const sdName = set.short_dir;
    const sd = typeof sdName === 'string' && sdName && !/[\\/]/.test(sdName) && sdName !== '..' && sdName !== '.' ? join(dir, sdName) : '';
    if (!sd || !existsSync(sd) || !statSync(sd).isDirectory()) bad(`short_dir ${JSON.stringify(sdName)} is not a folder directly inside the set folder`);
    else {
      const found: Record<string, string> = {};
      for (const name of set.files) {
        const p = join(sd, `${name}${TEXT_SUFFIX}`);
        if (!existsSync(p)) bad(`${sdName}/${name}${TEXT_SUFFIX} is missing`);
        else found[name] = readFileSync(p, 'utf-8').replace(/\r\n/g, '\n');
      }
      if (!shortProblems.length) shortTexts = found;
    }
  }
  return { set: { dir, source, set, roles, texts, ...(shortTexts ? { shortTexts } : {}), ...(shortProblems.length ? { shortProblems } : {}) }, problems };
}

export const NAMED_ROLES = [
  'business_rules', 'acceptance_criteria', 'requirements', 'edge_cases', 'evidence_required', 'phases', 'phase_goal',
  'tasks', 'definition_of_done', 'summary', 'change_ref', 'commit_ref', 'related', 'evidence_table', 'test_result',
  'reproduce_failure', 'notes', 'problems', 'evidence_files', 'terms', 'risks',
];
export const COLUMN_ROLES = ['requirement', 'evidence', 'status', 'result', 'reason', 'text', 'proof_row', 'file', 'kind', 'sha256', 'steps'];
/** The slots `kg pr export` fills in the PR/MR body text; a declared slot outside this list would reach the host as raw {{text}} (T7). */
export const BODY_SLOTS: readonly string[] = ['bead', 'table', 'files_table', 'files', 'test_result', 'account', 'packet_files'];
/** The embed formats a PR_BODY roles file must give (one per kind of evidence file). */
export const EMBED_KEYS: readonly string[] = ['image', 'video', 'text', 'link'];
export const FIELD_ROLES = ['evidence', 'expected', 'actual'];
export const STATUS_KEYS = ['pass', 'fail', 'not_proven'];
export const VERDICT_KEYS = ['pass', 'fail', 'needs_review'];

const FENCE = /^\s*```/;

/** Lines outside fenced blocks, 1-based numbers. */
export function unfencedLines(text: string): { n: number; text: string }[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const keep: { n: number; text: string }[] = [];
  let inFence = false;
  lines.forEach((l, i) => {
    if (FENCE.test(l)) { inFence = !inFence; return; }
    if (!inFence) keep.push({ n: i + 1, text: l });
  });
  return keep;
}

/** `## Phase {n}: {title}` -> /^## Phase (?<n>\d+): (?<title>.+)$/ */
export function headingPattern(heading: string): RegExp {
  const esc = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace('\\{n\\}', '(?<n>\\d+)').replace('\\{title\\}', '(?<title>.+)');
  return new RegExp(`^${esc}$`);
}

function headingHits(lines: { n: number; text: string }[], heading: string, repeat: boolean): number[] {
  const re = repeat ? headingPattern(heading) : null;
  return lines.filter(l => (re ? re.test(l.text.trim()) : l.text.trim() === heading)).map(l => l.n);
}
function prefixCount(lines: { n: number; text: string }[], prefix: string): number {
  return lines.filter(l => l.text.trimStart().startsWith(prefix)).length;
}
function headerCellsAfter(lines: { n: number; text: string }[], afterLine: number): string[] {
  const row = lines.find(l => l.n > afterLine && l.text.trimStart().startsWith('|'));
  if (!row) return [];
  return row.text.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
}

function checkT2(name: string, roles: RolesFile, text: string, push: (r: string, f: string, why: string) => void): void {
  const file = `${name}.md`;
  const lines = unfencedLines(text);
  const firsts: { heading: string; at: number }[] = [];
  for (const s of roles.sections ?? []) {
    const hits = headingHits(lines, s.heading, !!s.repeat);
    const min = s.min ?? 1;
    if (s.repeat ? hits.length < min : hits.length !== 1) {
      push('T2', file, hits.length === 0
        ? `heading "${s.heading}" is declared but not in the text`
        : `heading "${s.heading}" occurs ${hits.length} times, declared ${s.repeat ? `at least ${min}` : 'once'}`);
    }
    if (hits.length) firsts.push({ heading: s.heading, at: hits[0] });
    for (const p of s.parts ?? []) {
      if (!p.line_prefix) continue;
      const c = prefixCount(lines, p.line_prefix);
      const want = s.repeat ? Math.max(hits.length, 1) : 1;
      if (s.repeat ? c < want : c !== 1) push('T2', file, c === 0 ? `line prefix "${p.line_prefix}" is declared but not in the text` : `line prefix "${p.line_prefix}" occurs ${c} times, expected ${s.repeat ? `at least ${want}` : 'once'}`);
    }
    if (s.table && hits.length) {
      const cells = headerCellsAfter(lines, hits[0]);
      for (const c of s.table.columns) if (!cells.includes(c.header)) push('T2', file, `table header "${c.header}" is declared but not in the text`);
    }
  }
  if ((roles.section_order ?? 'declared') === 'declared') {
    for (let i = 1; i < firsts.length; i++) {
      if (firsts[i].at < firsts[i - 1].at) push('T2', file, `heading "${firsts[i].heading}" is out of the declared order`);
    }
  }
  const o = roles.output;
  if (o) {
    const once = (what: string, v: string, count: number) => {
      if (count !== 1) push('T2', file, count === 0 ? `${what} "${v}" is declared but not in the text` : `${what} "${v}" occurs ${count} times, declared once`);
    };
    for (const h of [o.verdict?.heading, o.requirement_table?.heading, o.issues?.heading, o.missing_evidence?.heading, o.summary?.heading]) {
      if (h) once('heading', h, headingHits(lines, h, false).length);
    }
    for (const pfx of [o.verdict?.line_prefix, ...(o.issues?.fields ?? []).map(f => f.line_prefix)]) {
      if (pfx) once('line prefix', pfx, prefixCount(lines, pfx));
    }
    if (o.requirement_table) {
      const at = headingHits(lines, o.requirement_table.heading, false)[0];
      const cells = at ? headerCellsAfter(lines, at) : [];
      for (const c of o.requirement_table.columns) if (!cells.includes(c.header)) push('T2', file, `table header "${c.header}" is declared but not in the text`);
      const words = o.requirement_table.places?.capture_words;
      if (words !== undefined && (!words || !text.includes(words))) push('T2', file, `capture words "${words}" are declared but not in the text`);
    }
    if (o.effects) {
      const { heading, columns, none_word: none, words } = o.effects;
      // the table is part of a rule, not of the required output: its heading and words stand inside sentences
      if (!text.includes(heading)) push('T2', file, `heading "${heading}" is declared but not in the text`);
      const rows = lines.filter(l => l.text.trimStart().startsWith('|')).map(l => splitRow(l.text));
      for (const c of columns ?? []) if (!rows.some(cells => cells.includes(c.header))) push('T2', file, `table header "${c.header}" is declared but not in the text`);
      if (none !== undefined && !new RegExp(`\\b${none}\\b`).test(text)) push('T2', file, `none word "${none}" is declared but not in the text`);
      for (const w of Object.values(words ?? {}).filter(x => typeof x === 'string')) if (!new RegExp(`\\b${w}\\b`).test(text)) push('T2', file, `verdict word "${w}" is declared but not in the text`);
    }
  }
}

function checkWords(file: string, what: string, words: Record<string, string> | undefined, keys: string[], push: (r: string, f: string, why: string) => void): void {
  if (!words) return;
  for (const k of keys) if (!words[k]) push('T5', file, `${what} has no word for ${k}`);
  const vals = Object.values(words);
  if (new Set(vals).size !== vals.length) push('T5', file, `${what} has a word used twice`);
}

/** An effects block has its none word or its two verdict words, never both, none empty; the two words differ in more than their letter case. */
function checkEffectWords(file: string, effects: NonNullable<OutputDecl['effects']>, push: (r: string, f: string, why: string) => void): void {
  const { none_word: none, words } = effects;
  if ((none === undefined) === (words === undefined)) push('T5', file, 'effects declares none_word or words, exactly one of them');
  if (none === '') push('T5', file, 'effects none_word is empty');
  if (!effects.columns?.length) push('T5', file, 'effects declares no columns');
  if (words === undefined) return;
  const [holds, breaks] = [words?.holds, words?.breaks].map(w => (typeof w === 'string' ? w.toLowerCase() : ''));
  if (!holds || !breaks) push('T5', file, 'effects words has no word for holds or for breaks');
  else if (holds === breaks) push('T5', file, 'effects words has a word used twice');
}

/** The slots buildPrompt (validate.ts) fills; a declared slot outside this list would reach the runner as raw {{text}} (T7). */
export const FILLED_SLOTS: readonly string[] = ['branch', 'repo'];

/** T2-T5, T7 and T8 (spec 6.6); T6 is fullTemplateCheck's (lint.ts). */
export function checkTemplateSet(set: TemplateSet, modes: Record<string, string[]>): { problems: TemplateProblem[]; info: string[] } {
  const problems: TemplateProblem[] = [];
  const push = (rule: string, file: string, reason: string) => problems.push({ rule, file, reason });
  const names = Object.keys(set.roles);
  const declaredRoles = new Map<string, string>(); // role -> file that declares it
  const prefixes = new Map<string, string>();
  const lists: { file: string; owner: string; list: ListDecl }[] = [];

  for (const name of names) {
    const roles = set.roles[name];
    const rf = `${name}.roles.json`;
    checkT2(name, roles, set.texts[name] ?? '', push);
    const keys = new Set<string>();
    for (const s of roles.sections ?? []) {
      if (s.role === 'section') {
        if (!s.key) push('T3', rf, `a plain section has no key (heading "${s.heading}")`);
        else if (keys.has(s.key)) push('T3', rf, `section key "${s.key}" is declared twice`);
        else keys.add(s.key);
      } else if (!NAMED_ROLES.includes(s.role)) push('T3', rf, `role "${s.role}" is unknown`);
      else if (declaredRoles.has(s.role)) push('T3', rf, `role "${s.role}" is declared twice in the set`);
      else declaredRoles.set(s.role, name);
      if (s.sourced && !(roles.sources?.kinds?.length && roles.sources.prefix && roles.sources.suffix && roles.sources.separator)) push('T3', rf, `section "${s.heading}" is sourced but the file declares no sources (prefix, suffix, separator, kinds)`);
      if (s.list) lists.push({ file: rf, owner: s.role, list: s.list });
      for (const p of s.parts ?? []) {
        if (!NAMED_ROLES.includes(p.role)) push('T3', rf, `role "${p.role}" is unknown`);
        else if (declaredRoles.has(p.role)) push('T3', rf, `role "${p.role}" is declared twice in the set`);
        else declaredRoles.set(p.role, name);
        if (p.list) lists.push({ file: rf, owner: p.role, list: p.list });
      }
      if (s.table) {
        for (const c of s.table.columns) if (!COLUMN_ROLES.includes(c.role)) push('T3', rf, `column role "${c.role}" is unknown`);
        checkWords(rf, 'status_words', s.table.status_words, STATUS_KEYS, push);
      }
    }
    const o = roles.output;
    if (o) {
      for (const c of o.requirement_table?.columns ?? []) if (!COLUMN_ROLES.includes(c.role)) push('T3', rf, `column role "${c.role}" is unknown`);
      for (const f of o.issues?.fields ?? []) if (!FIELD_ROLES.includes(f.role)) push('T3', rf, `field role "${f.role}" is unknown`);
      checkWords(rf, 'verdict words', o.verdict?.words, VERDICT_KEYS, push);
      checkWords(rf, 'result_words', o.requirement_table?.result_words, STATUS_KEYS, push);
      if (o.effects) checkEffectWords(rf, o.effects, push);
      const sev = o.issues?.severities ?? [];
      if (o.issues && sev.length === 0) push('T5', rf, 'severities is empty');
      if (sev.some(x => !x.key || !x.word)) push('T5', rf, 'a severity has an empty key or word');
      if (new Set(sev.map(x => x.word)).size !== sev.length || new Set(sev.map(x => x.key)).size !== sev.length) push('T5', rf, 'severities repeat a key or a word');
    }
  }
  if (!declaredRoles.has('evidence_table')) push('T3', 'set.json', 'no file declares evidence_table');
  if (declaredRoles.has('evidence_files') && declaredRoles.get('evidence_files') !== declaredRoles.get('evidence_table')) push('T4', `${declaredRoles.get('evidence_files')}.roles.json`, `evidence_files must be declared in ${declaredRoles.get('evidence_table')}, the file that declares evidence_table`);

  for (const l of lists) {
    const other = prefixes.get(l.list.id_prefix);
    if (other) push('T4', l.file, `id prefix ${l.list.id_prefix} is also used by ${other}`);
    else prefixes.set(l.list.id_prefix, l.owner);
    for (const r of l.list.serves ?? []) if (!declaredRoles.has(r)) push('T4', l.file, `${l.owner}.serves names "${r}", declared nowhere`);
  }
  for (const name of names) {
    for (const s of set.roles[name].sections ?? []) {
      for (const r of s.table?.rows_for ?? []) if (!declaredRoles.has(r)) push('T4', `${name}.roles.json`, `rows_for names "${r}", declared nowhere`);
    }
  }
  const files = new Set(set.set.files);
  if (!files.has(set.set.bead)) push('T4', 'set.json', `bead names ${set.set.bead}, which is not a file of the set`);

  // T7 (spec 6.6; sub-project 4, where a step prompt is first read)
  for (const name of Object.values(set.set.step_prompts)) {
    const declared = Object.values(set.roles[name]?.slots ?? {});
    const used = new Set((set.texts[name] ?? '').match(/\{\{[^{}]*\}\}/g) ?? []);
    for (const tok of used) if (!declared.includes(tok)) push('T7', `${name}.md`, `slot ${tok} is used but not declared`);
    for (const tok of declared) if (!used.has(tok)) push('T7', `${name}.md`, `slot ${tok} is declared but absent`);
    for (const [slot, tok] of Object.entries(set.roles[name]?.slots ?? {})) if (!FILLED_SLOTS.includes(slot)) push('T7', `${name}.md`, `slot ${tok} is declared but the validator never fills it`);
  }

  // T7 for the PR/MR body: its slots are declared = used, filled by the exporter, and every embed format exists
  if (set.set.pr_body) {
    const name = set.set.pr_body;
    const roles = set.roles[name];
    const declared = Object.values(roles?.slots ?? {});
    const used = new Set((set.texts[name] ?? '').match(/\{\{[^{}]*\}\}/g) ?? []);
    for (const tok of used) if (!declared.includes(tok)) push('T7', `${name}.md`, `slot ${tok} is used but not declared`);
    for (const tok of declared) if (!used.has(tok)) push('T7', `${name}.md`, `slot ${tok} is declared but absent`);
    for (const [slot, tok] of Object.entries(roles?.slots ?? {})) if (!BODY_SLOTS.includes(slot)) push('T7', `${name}.md`, `slot ${tok} is declared but the exporter never fills it`);
    for (const k of EMBED_KEYS) if (typeof (roles?.embeds as unknown as Record<string, unknown> | undefined)?.[k] !== 'string') push('T7', `${name}.roles.json`, `embeds has no format for ${k}`);
    // the packet_files slot needs a block format, a list-line format and a label for each file of the set
    if (roles?.slots?.packet_files && used.has(roles.slots.packet_files)) {
      for (const k of ['packet_block', 'packet_line'] as const) if (typeof roles?.[k] !== 'string') push('T7', `${name}.roles.json`, `${k} is missing (the text uses packet_files)`);
      for (const f of set.set.files) if (typeof roles?.packet_labels?.[f] !== 'string') push('T7', `${name}.roles.json`, `packet_labels has no label for ${f} (the text uses packet_files)`);
    }
  }

  const evidenceFile = declaredRoles.get('evidence_table');
  // Only `full` exists (decision 311b346c); extra modes are ignored with an info line, never a problem [M1].
  for (const [mode, list] of Object.entries(modes)) {
    if (evidenceFile && !list.includes(evidenceFile)) push('T8', 'set.json', `mode "${mode}" has no evidence file`);
    for (const f of list) if (!files.has(f)) push('T4', 'set.json', `mode "${mode}" names ${f}, which is not a file of the set`);
  }
  return { problems, info: [] };
}

export interface ActiveSet {
  set: TemplateSet | null;
  dir: string;
  source: 'project' | 'shipped';
  /** Lookup problems and template-check problems, written as K1 lines (empty = usable). */
  k1: string[];
  /** The raw T problems (for `kg pr templates check`). */
  problems: TemplateProblem[];
  info: string[];
}

export type SetCheck = (set: TemplateSet, modes: Record<string, string[]>) => { problems: TemplateProblem[]; info: string[] };

/**
 * Spec 6.1: the project folder when it exists (and is wholly committed), else the shipped set.
 * `check` defaults to checkTemplateSet; the linter passes its fuller check (T6, task C6), which
 * keeps templates.ts free of an import of lint.ts (no module cycle).
 */
export function activeTemplateSet(root: string, modesSetting: unknown, check: SetCheck = checkTemplateSet): ActiveSet {
  const projDir = join(root, PROJECT_TEMPLATES_REL);
  if (!existsSync(projDir)) return finish(shippedTemplatesDir(), 'shipped', modesSetting, [], check);
  const lookup: string[] = [];
  const ls = git(root, ['ls-files', '--', PROJECT_TEMPLATES_REL]);
  if (ls.status !== 0) {
    lookup.push(`K1 template: ${PROJECT_TEMPLATES_REL}/ is not in a git repository | fix: commit the template folder in the project's repository`);
  } else {
    // paths relative to the template folder, so files under a subfolder (short_dir) count too
    const rel = (p: string) => p.slice(PROJECT_TEMPLATES_REL.length + 1);
    const tracked = new Set(ls.stdout.split('\n').filter(Boolean).map(rel));
    const changed = new Set(git(root, ['status', '--porcelain', '--untracked-files=all', '--', PROJECT_TEMPLATES_REL]).stdout.split('\n').filter(Boolean).map(l => rel(l.slice(3).trim())));
    for (const f of listFilesUnder(projDir).sort()) {
      if (!tracked.has(f)) lookup.push(`K1 template: ${PROJECT_TEMPLATES_REL}/${f} is not committed | fix: commit the template folder (git add ${PROJECT_TEMPLATES_REL}) or delete it`);
      else if (changed.has(f)) lookup.push(`K1 template: ${PROJECT_TEMPLATES_REL}/${f} has uncommitted edits | fix: commit or revert the template edit`);
    }
  }
  return finish(projDir, 'project', modesSetting, lookup, check);
}

/** Every file under `dir`, recursively, as a path relative to `dir` with `/`. */
function listFilesUnder(dir: string, rel = ''): string[] {
  return readdirSync(join(dir, rel)).flatMap(f => {
    const p = rel ? `${rel}/${f}` : f;
    return statSync(join(dir, p)).isDirectory() ? listFilesUnder(dir, p) : [p];
  });
}

function finish(dir: string, source: 'project' | 'shipped', modesSetting: unknown, lookup: string[], check: SetCheck): ActiveSet {
  if (lookup.length) return { set: null, dir, source, k1: lookup, problems: [], info: [] };
  const loaded = loadTemplateSet(dir, source);
  if (!loaded.set) return { set: null, dir, source, k1: loaded.problems.map(p => `K1 template: ${formatProblem(p)}`), problems: loaded.problems, info: [] };
  const checked = check(loaded.set, effectiveModes(loaded.set, modesSetting));
  checked.info.push(...ignoredModesInfo(loaded.set, modesSetting));
  for (const p of loaded.set.shortProblems ?? []) checked.info.push(`info: short texts ignored: ${formatProblem(p)}`);
  const usable = checked.problems.length === 0;
  return {
    set: usable ? loaded.set : null, dir, source,
    k1: checked.problems.map(p => `K1 template: ${formatProblem(p)}`),
    problems: checked.problems, info: checked.info,
  };
}

/** Every packet needs every file of the set: one mode, `full` (decision 311b346c). */
export function effectiveModes(set: TemplateSet, _modesSetting?: unknown): Record<string, string[]> {
  return { full: [...set.set.files] };
}

/** One info line per mode named in set.json or pr.gate.modes other than `full`, or a `full` list that differs from the set's files. */
export function ignoredModesInfo(set: TemplateSet, modesSetting: unknown): string[] {
  const lines: string[] = [];
  const same = (l: unknown) => Array.isArray(l) && l.length === set.set.files.length && set.set.files.every(f => l.includes(f));
  for (const m of [set.set.modes, isObj(modesSetting) ? modesSetting : {}]) {
    for (const [mode, list] of Object.entries(m ?? {})) {
      if (mode === 'full' && same(list)) continue;
      lines.push(`info: pr.gate.modes ${mode} ignored: every packet needs every file (decision 311b346c)`);
    }
  }
  return [...new Set(lines)];
}

/** Spec 6.7: sha256 of the canonical JSON of the roles of `files`, in that order. */
export function rolesHash(set: TemplateSet, files: string[]): string {
  return `sha256:${sha256Hex(canonicalJson(files.map(f => set.roles[f])))}`;
}

/**
 * K2 (item 36): the optional sections (`required: false`) the active set holds that a packet written before them did not. Tries every
 * non-empty subset of the optional sections of `files`, smallest first, and returns the first whose removal gives `storedHash`;
 * null when none does; `{ tooMany }` when the roles hold more than 10 optional sections (at most 1,023 fingerprints are tried).
 */
export function addedOptionalSections(set: TemplateSet, files: string[], storedHash: string): { added: { file: string; heading: string }[] } | { tooMany: number } | null {
  const optional = files.flatMap(file => (set.roles[file].sections ?? []).filter(s => s.required === false).map(s => ({ file, heading: s.heading, section: s })));
  if (optional.length > 10) return { tooMany: optional.length };
  const count = (m: number): number => m.toString(2).replace(/0/g, '').length;
  const masks = Array.from({ length: 2 ** optional.length - 1 }, (_, i) => i + 1).sort((a, b) => count(a) - count(b) || a - b);
  for (const mask of masks) {
    const dropped = new Set(optional.filter((_, i) => (mask >> i) & 1).map(o => o.section));
    const roles = { ...set.roles };
    for (const f of files) roles[f] = { ...set.roles[f], sections: (set.roles[f].sections ?? []).filter(s => !dropped.has(s)) };
    if (rolesHash({ ...set, roles }, files) === storedHash) return { added: optional.filter(o => dropped.has(o.section)).map(({ file, heading }) => ({ file, heading })) };
  }
  return null;
}

/** The name of the file whose roles declare `role` (a section or a part), or null. */
/**
 * The file declaring `role` and its roles, read straight from the template folder (the project's if it has one, else the
 * shipped one) with NO set check and no git: for the hot hooks that only need one file's roles. null when unreadable.
 */
export function lightRolesFor(root: string, role: string): { name: string; textFile: string; roles: RolesFile } | null {
  try {
    const proj = join(root, PROJECT_TEMPLATES_REL);
    const dir = existsSync(proj) ? proj : shippedTemplatesDir();
    const files = (JSON.parse(readFileSync(join(dir, SET_FILE), 'utf-8')) as { files: string[] }).files;
    for (const name of files) {
      const roles = JSON.parse(readFileSync(join(dir, `${name}${ROLES_SUFFIX}`), 'utf-8')) as RolesFile;
      if ((roles.sections ?? []).some(s => s.role === role || (s.parts ?? []).some(p => p.role === role))) return { name, textFile: `${name}${TEXT_SUFFIX}`, roles };
    }
  } catch { /* unreadable: no view */ }
  return null;
}

export function fileDeclaring(set: TemplateSet, role: string): string | null {
  for (const name of set.set.files) {
    for (const s of set.roles[name]?.sections ?? []) {
      if (s.role === role || (s.parts ?? []).some(p => p.role === role)) return name;
    }
  }
  return null;
}
