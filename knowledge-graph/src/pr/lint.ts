/**
 * The linter (spec 9.1): deterministic, no model, no daemon. Pure rule functions over an
 * opened packet; runLint is what `kg pr lint`, `kg pr status` and the tests call.
 */
import { packetDiffHash, proofHead, readCommits, changedPaths, git, shortHash, KG_DATA_PATHS, type DiffHash } from './diff-hash.js';
import { withGitCache } from '../git-cache.js';
import { stampDrift } from './stamp.js';
import { existsSync, readFileSync, statSync } from 'fs';
import { join, isAbsolute, resolve, relative, basename, dirname, posix } from 'path';
import { refPrefix } from '../tools/step-ref.js';
import { getSetting } from './settings.js';
import { architectDocFolders } from './modules.js';
import { runBoundaries, type GraphSetting } from './boundaries.js';
import { LOG_FORMAT, parseLog, refsCase, describeCase } from './trailer-check.js';
import { computeRows, evidenceFor, loadLedger, latestProofs, rowFault, testResultFault, renderRelated, sectionOf, DIFF_LINE, evidenceTable, evidenceFilesTable, fileCells, fileProofs, evidenceFilePath, hashFile, splitCommand, proofState, isServerQuestion, type RunRecord } from './evidence.js';
import { checkProofCommand, formatProofProblem, makeProofContext } from './proof-command.js';
import { fileDeclaring, checkTemplateSet, type RolesFile, type TemplateSet, type TemplateProblem } from './templates.js';
import { sectionName, parseFile, type Citation, type Item, type ParsedFile } from './roles-parse.js';
import { checkEpicQuality } from './epic-quality.js';
import { splitEpicTitle, missingTitle } from './agent-review.js';
import { openStepsInSync } from './steps.js';
import { rulesV, rulesAgentReview } from './validation-rules.js';
import { bodyFiles, secretPlaces } from './pr-body.js';
import { impactOn, impactViolations } from './module-impact.js';
import { coverageOn, coverageLint } from './module-coverage.js';
import { openPacket, OpenError, listDeclOf, ensureAccountFile, type Opened, type PacketModel } from './packet-store.js';

export interface Violation { rule: string; file: string; line?: number; item?: string; reason: string; fix?: string }

export function formatViolation(v: Violation): string {
  return `${v.rule} ${v.file}${v.line ? `:${v.line}` : ''}${v.item ? ` ${v.item}` : ''}: ${v.reason}${v.fix ? ` | fix: ${v.fix}` : ''}`;
}

/** `lookup` is set when the packet lookup itself failed (kind 'none' = the branch has no packet), so a caller can tell that from a lint failure. */
export interface LintRun { exitCode: number; violations: Violation[]; info: string[]; lines: string[]; lookup?: 'none' | 'unreadable' | 'ambiguous' }

/** Roles each rule needs; "a|b" = any of. Rules not listed need no role. */
export const RULE_NEEDS: Record<string, string[]> = {
  C1: ['acceptance_criteria', 'requirements'], C3: ['business_rules', 'requirements'], C4: ['requirements', 'evidence_required'],
  C5: ['tasks', 'requirements'], C6: ['evidence_table'], C7: ['tasks', 'evidence_required'], G3: ['business_rules|requirements'],
  X3: ['evidence_table'], X4: ['evidence_table'], X5: ['evidence_table'],
  E1: ['evidence_table'], E2: ['evidence_table'], E3: ['evidence_table', 'reproduce_failure'], E4: ['tasks', 'evidence_table'],
  E5: ['tasks'], E6: ['summary'], E7: ['evidence_table', 'notes'], E8: ['problems'], E9: ['problems'],
  W4: ['tasks', 'evidence_table'], W5: ['tasks'],
};

export interface Ctx {
  o: Opened; model: PacketModel; complete: boolean; planning?: boolean; diff: DiffHash | null;
  v: Violation[]; info: string[]; ledgerBroken: boolean; records: RunRecord[];
}

const label = (name: string) => `${name}.md`;

/** The mode file declaring `role`, or null. */
function fileOfRole(o: Opened, role: string): string | null {
  const f = fileDeclaring(o.set, role);
  return f && o.modeFiles.includes(f) ? f : null;
}

/** Skip (with an info line) when a needed role is undeclared in the mode or its file is absent. */
export function canRun(ctx: Ctx, rule: string): boolean {
  for (const need of RULE_NEEDS[rule] ?? []) {
    const options = need.split('|');
    const files = options.map(r => fileOfRole(ctx.o, r)).filter((f): f is string => f !== null);
    if (files.length === 0) { ctx.info.push(`info: ${rule} skipped: no file of mode ${ctx.o.packet.mode} declares ${options.join(' or ')}`); return false; }
    if (!files.some(f => ctx.model.files[f])) { ctx.info.push(`info: ${rule} skipped: ${label(files[0])} is missing`); return false; }
  }
  return true;
}

/** For `kg pr templates check` (task C6): rules that never run in a mode for lack of a role. */
export function skippedRules(set: TemplateSet, mode: string, modeFiles: string[]): string[] {
  const declared = new Set<string>();
  for (const f of modeFiles) for (const s of set.roles[f]?.sections ?? []) { declared.add(s.role); for (const p of s.parts ?? []) declared.add(p.role); }
  const lines: string[] = [];
  for (const [rule, needs] of Object.entries(RULE_NEEDS)) {
    const missing = needs.filter(n => !n.split('|').some(r => declared.has(r)));
    if (missing.length) lines.push(`info: ${rule} will not run in mode ${mode}: no file declares ${missing.join(', ')}`);
  }
  return lines;
}

// ---------- P2 / P3 / I1 / I2: also used by T6 on the template examples ----------

const stripFence = (lines: string[]): string => {
  const t = lines.map(l => l.trim()).filter(Boolean);
  if (t.length >= 2 && t[0].startsWith('```') && t[t.length - 1] === '```') return t.slice(1, -1).join('\n');
  return t.join('\n');
};

/**
 * The template-role check of an Epic text (spec 8.3): P2, P3 and I1, every violation labelled
 * `label` (a bead's `bead <ref>`, or a draft file's name). Used by `kg pr epic check`.
 */
/** The prefix the daemon mints bead refs with for the project holding `kgDir` (`src/daemon.ts`). */
export const projectRefPrefix = (kgDir: string): string => refPrefix(basename(dirname(kgDir)));

export function checkEpic(set: TemplateSet, text: string, label: string, root?: string, opts: { requireTitle?: boolean; prefix?: string } = {}): Violation[] {
  const name = set.set.bead;
  const roles = set.roles[name];
  const pf = parseFile(name, text, roles);
  const v: Violation[] = [];
  // A file (not a bead's text) must open with the title line, as the bead write requires.
  if (opts.requireTitle && !splitEpicTitle(text, roles).title) v.push({ rule: 'P2', file: pf.label, line: 1, ...missingTitle(roles) });
  v.push(...checkStructure(pf, roles, idKindsOf(set), opts.prefix), ...checkPlaceholders(pf, placeholderSource(set, name)), ...checkIds([pf], set, () => true));
  // With a folder, the citations are read at HEAD, as the planning check reads the Epic when it has no diff (the same `citationIssue`).
  // The place names the short sha and the folder, so a check run in the wrong worktree shows which one it read.
  if (root !== undefined) {
    const sha = git(root, ['rev-parse', '--short', 'HEAD']);
    const where = `HEAD${sha.status === 0 && sha.stdout.trim() ? ` ${sha.stdout.trim()}` : ''} of ${root}`;
    for (const c of pf.citations) {
      const issue = citationIssue(c, headFile(root, c.path, 'HEAD'), where, root);
      if (!issue) continue;
      const missing = issue.reason.includes(`does not exist at ${where}`);
      v.push({ rule: issue.rule, file: pf.label, item: c.item ?? undefined, reason: issue.reason, fix: missing ? 'run the check from the worktree of the branch that holds the file, or correct the path' : issue.fix });
    }
  }
  return v.map(x => ({ ...x, file: label }));
}

/** The item id prefixes the template set declares (every list of every roles file): what `R-1` or `T-1.2` is built from. Read from the files, never written in code (PR5). */
export function idKindsOf(set: TemplateSet): string[] {
  const kinds = new Set<string>();
  for (const r of Object.values(set.roles)) for (const s of r.sections ?? []) {
    if (s.list) kinds.add(s.list.id_prefix);
    for (const p of s.parts ?? []) if (p.list) kinds.add(p.list.id_prefix);
  }
  return [...kinds];
}

export function checkStructure(pf: ParsedFile, roles: RolesFile, idKinds?: readonly string[], prefix?: string): Violation[] {
  const v: Violation[] = [];
  const f = pf.label;
  const firsts: { decl: string; at: number }[] = [];
  for (const decl of roles.sections ?? []) {
    const name = decl.role === 'section' ? `key ${decl.key}` : `role ${decl.role}`;
    const found = pf.sections.filter(s => s.decl === decl);
    const min = decl.repeat ? (decl.min ?? 1) : 1;
    if (found.length < min) { if (decl.required) v.push({ rule: 'P2', file: f, reason: `required section (${name}) is missing` }); continue; }
    firsts.push({ decl: name, at: found[0].headingLine });
    for (const s of found) {
      const body = s.body.filter(b => b.text.trim()).map(b => b.text);
      const isNone = decl.none_text !== undefined && stripFence(body) === decl.none_text;
      const sectItems = pf.items.filter(i => i.role === decl.role && i.line > s.headingLine && i.line <= s.headingLine + s.body.length);
      const sectBad = pf.badItems.filter(b => b.line > s.headingLine && b.line <= s.headingLine + s.body.length);
      const empty = !isNone && (body.length === 0 || (decl.list && sectItems.length === 0 && sectBad.length === 0) || (decl.table && !pf.tables.some(t => t.headerLine > s.headingLine && t.headerLine <= s.headingLine + s.body.length)));
      if (decl.required && empty) v.push({ rule: 'P2', file: f, line: s.headingLine, reason: `required section (${name}) is empty` });
      for (const p of decl.parts ?? []) {
        if (!p.required) continue;
        if (p.line_prefix) {
          const part = pf.parts.find(x => x.role === p.role && x.line > s.headingLine && x.line <= s.headingLine + s.body.length);
          if (!part) v.push({ rule: 'P2', file: f, line: s.headingLine, reason: `required part (role ${p.role}) is missing` });
          else if (!part.value) v.push({ rule: 'P2', file: f, line: part.line, reason: `required part (role ${p.role}) is empty` });
        } else if (p.list) {
          const n = pf.items.filter(i => i.role === p.role && i.line > s.headingLine && i.line <= s.headingLine + s.body.length).length
            + pf.badItems.filter(b => b.role === p.role && b.line > s.headingLine && b.line <= s.headingLine + s.body.length).length;
          if (n === 0) v.push({ rule: 'P2', file: f, line: s.headingLine, reason: `required part (role ${p.role}) is empty` });
        }
      }
    }
  }
  if ((roles.section_order ?? 'declared') === 'declared') {
    for (let i = 1; i < firsts.length; i++) if (firsts[i].at < firsts[i - 1].at) v.push({ rule: 'P2', file: f, line: firsts[i].at, reason: `section (${firsts[i].decl}) is out of the declared order` });
  }
  v.push(...checkEpicQuality(pf, roles, idKinds, prefix));
  return v;
}

/** The text P3 takes its placeholder tokens from: the full text plus the short text (U4b), when the set has one. */
export const placeholderSource = (set: TemplateSet, name: string): string => `${set.texts[name] ?? ''}\n${set.shortTexts?.[name] ?? ''}`;

const FIELD = /<[^<>\n]+>/g;
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Each template line that holds a field, as a pattern: its fixed text literally (trimmed), each field "any text"; `fields` lists them in order. */
interface FieldShape { re: RegExp; fields: string[]; /** a table row: its cells, so a field is judged in its own cell whatever the other cells hold */ cells?: string[] }
const cellsOf = (line: string): string[] => line.split('|').slice(1, -1).map(c => c.trim());

function fieldShapes(templateText: string): FieldShape[] {
  const shapes: FieldShape[] = [];
  for (const line of new Set(templateText.split('\n').map(l => l.trim()))) {
    const parts = line.split(/(<[^<>\n]+>)/);
    if (parts.length < 3) continue;
    shapes.push({ re: new RegExp(`^${parts.map((p, i) => i % 2 ? '(.*?)' : escRe(p)).join('')}$`), fields: parts.filter((_p, i) => i % 2), ...(line.startsWith('|') ? { cells: cellsOf(line) } : {}) });
  }
  return shapes;
}

/**
 * True when `token` on this packet line is an unreplaced field: written bare (outside every backtick span), or written inside a span on a
 * line with the shape of a template line holding it, in the field's own place. A backticked field named in a sentence is not one.
 */
function isUnreplaced(line: string, token: string, shapes: FieldShape[]): boolean {
  let at = line.indexOf(token);
  while (at !== -1) {
    if ((line.slice(0, at).match(/`/g) ?? []).length % 2 === 0) return true;
    at = line.indexOf(token, at + 1);
  }
  const text = line.trim();
  const cells = text.startsWith('|') ? cellsOf(text) : null;
  if (cells && shapes.some(s => s.cells?.length === cells.length && s.cells.some((c, k) => c.replace(/^`|`$/g, '') === token && cells[k].replace(/^`|`$/g, '') === token))) return true;
  return shapes.some(s => {
    const m = s.re.exec(text);
    return !!m && s.fields.some((f, k) => f === token && m[k + 1].replace(/^`|`$/g, '') === token);
  });
}

export function checkPlaceholders(pf: ParsedFile, templateText: string): Violation[] {
  const tokens = [...new Set(templateText.match(FIELD) ?? [])];
  const shapes = fieldShapes(templateText);
  const v: Violation[] = [];
  // The indented lines under a `- run:` line of the test result are a run's captured output (kg pr evidence sync writes them): not the author's text
  const output = new Set<number>();
  const tr = sectionOf(pf, 'test_result');
  let inRun = false;
  for (const b of tr?.body ?? []) {
    if (b.text.startsWith('- run:')) inRun = true;
    else if (inRun && b.text.startsWith('    ')) output.add(b.line);
    else inRun = false;
  }
  pf.lines.forEach((l, i) => { if (output.has(i + 1)) return; for (const t of tokens) if (l.includes(t) && isUnreplaced(l, t, shapes)) v.push({ rule: 'P3', file: pf.label, line: i + 1, reason: `placeholder ${t} was not replaced` }); });
  return v;
}

/** I1 over every parsed file; I2 with `present(role)` telling whether a role's file is there. */
export function checkIds(files: ParsedFile[], set: TemplateSet, present: (role: string) => boolean): Violation[] {
  const v: Violation[] = [];
  const seen = new Map<string, Item>();
  for (const pf of files) {
    for (const b of pf.badItems) v.push({ rule: 'I1', file: pf.label, line: b.line, reason: b.reason });
    for (const it of pf.items) {
      const first = seen.get(it.id);
      if (first) v.push({ rule: 'I1', file: pf.label, line: it.line, reason: `id ${it.id} is used twice (also ${first.file}:${first.line})` });
      else seen.set(it.id, it);
      for (const a of it.after) {
        const t = pf.items.find(x => x.id === a && x.role === it.role);
        const bad = !t ? `which is not a ${it.role} item of this file` : a === it.id ? 'the task itself' : t.phase !== null && it.phase !== null && t.phase > it.phase ? `which is in a later phase (${t.phase})` : '';
        if (bad) v.push({ rule: 'I3', file: pf.label, line: it.line, item: it.id, reason: `after ${a}, ${bad}` });
      }
    }
    // a cycle through `after` ids (self references are reported above)
    const byId = new Map(pf.items.map(x => [x.id, x]));
    for (const it of pf.items.filter(x => x.after.length)) {
      const seenIds = new Set<string>();
      const stack = it.after.filter(a => a !== it.id);
      while (stack.length) {
        const id = stack.pop() as string;
        if (id === it.id) { v.push({ rule: 'I3', file: pf.label, line: it.line, item: it.id, reason: 'after ids form a cycle through this task' }); break; }
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        stack.push(...(byId.get(id)?.after ?? []));
      }
    }
  }
  const prefixRole = new Map<string, string>();
  for (const r of Object.values(set.roles)) for (const s of r.sections ?? []) {
    if (s.list) prefixRole.set(s.list.id_prefix, s.role);
    for (const p of s.parts ?? []) if (p.list) prefixRole.set(p.list.id_prefix, p.role);
  }
  for (const it of seen.values()) {
    const allowed = listDeclOf(set, it.role)?.serves ?? [];
    for (const ref of it.refs) {
      const target = seen.get(ref);
      if (!target) {
        const role = prefixRole.get(ref.split('-')[0]);
        if (role && !present(role)) continue;
        v.push({ rule: 'I2', file: it.file, line: it.line, item: it.id, reason: `serves ${ref}, which does not exist` });
      } else if (!allowed.includes(target.role)) {
        v.push({ rule: 'I2', file: it.file, line: it.line, item: it.id, reason: `serves ${ref}, which a ${it.role} item may not serve` });
      }
    }
  }
  return v;
}

// ---------- the packet rules ----------

const ids = (items: Item[] | undefined): Set<string> => new Set((items ?? []).map(i => i.id));
const RULING = /(?<![A-Za-z0-9])(?:PB|R)-\d+(?![A-Za-z0-9])/g;

export interface RiskNames { heading: string; none: string; problemsFile: string; requirementsFile: string }

/**
 * A1-A3 (`--complete`, knowle-og86vs4 R-2): a risk in the account names the ruling that settles it. The risks section (the roles file
 * declares its heading and none-text) is every block from a line holding exactly that heading to the next heading of level 1 or 2.
 * A1: a top-level list item (its indented lines belong to it) names no PB-n / R-n, or names one that does not exist. A2: a line that
 * starts with the word of that heading (singular or plural) outside the section, or a heading that does so other than the section's own.
 * A3: text in the section that is neither a list item nor exactly the none-text (bare or as a list item).
 */
export function checkRisks(text: string, file: string, names: RiskNames, problemIds: Set<string>, requirementIds: Set<string>): Violation[] {
  const v: Violation[] = [];
  const { heading, none } = names;
  const bare = heading.replace(/^#+\s*/, '');
  const word = new RegExp(`^${bare.replace(/s$/i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`, 'i');
  const noneLines = new Set([none, `- ${none}`]);
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const inBlock = new Array<boolean>(lines.length).fill(false);
  let fenced = false;
  const fence = lines.map(l => { if (/^\s*```/.test(l)) { fenced = !fenced; return true; } return fenced; });
  for (let i = 0; i < lines.length; i++) {
    if (fence[i] || lines[i] !== heading) continue;
    inBlock[i] = true;
    for (let j = i + 1; j < lines.length && !(/^#{1,2} /.test(lines[j]) && !fence[j]); j++) inBlock[j] = true;
  }
  const A1 = `name an existing PB-n of ${names.problemsFile} or R-n of ${names.requirementsFile} in the risk line`;
  const A2 = `move this line to ${heading} as a list item that names its PB-n or R-n`;
  const A3 = `make this text a list item that names its PB-n or R-n, or write ${none}`;
  const flush = (item: { line: number; text: string } | null): void => {
    if (!item) return;
    const named = item.text.match(RULING) ?? [];
    const exists = (id: string): boolean => (id.startsWith('PB-') ? problemIds : requirementIds).has(id);
    if (!named.length || named.some(id => !exists(id))) v.push({ rule: 'A1', file, line: item.line, reason: named.length ? `the risk names ${named.filter(id => !exists(id)).join(', ')}, which does not exist` : 'a risk line names no PB-n or R-n', fix: A1 });
  };
  for (let start = 0; start < lines.length; start++) {
    if (!inBlock[start] || lines[start] !== heading) continue;
    let end = start + 1;
    while (end < lines.length && inBlock[end] && lines[end] !== heading) end++;
    const body = lines.slice(start + 1, end).map((l, k) => ({ l, n: start + 2 + k })).filter(x => x.l.trim() !== '');
    if (body.length === 1 && noneLines.has(body[0].l.trim())) continue;
    let item: { line: number; text: string } | null = null;
    for (const { l, n } of body) {
      if (/^<[^<>]+>$/.test(l.trim())) continue; // an unfilled template placeholder is P3's
      if (/^[-*] /.test(l)) { flush(item); item = noneLines.has(l.trim()) ? null : { line: n, text: l }; }
      else if (/^\s/.test(l) && item) item.text += `\n${l}`;
      else if (!noneLines.has(l.trim()) || /^\s/.test(l)) { flush(item); item = null; v.push({ rule: 'A3', file, line: n, reason: `text under ${bare} is not a list item`, fix: A3 }); }
    }
    flush(item);
  }
  lines.forEach((l, i) => {
    if (inBlock[i] || fence[i]) return;
    const h = /^#{1,6}\s+(.*)$/.exec(l);
    if (h ? word.test(h[1]) : word.test(l.replace(/^\s*(?:[-*]\s+)?(?:\*\*)?/, ''))) v.push({ rule: 'A2', file, line: i + 1, reason: 'a risk line outside its own section', fix: A2 });
  });
  return v;
}

function rulesK2P(ctx: Ctx): void {
  const { o, model } = ctx;
  if (ctx.complete) {
    for (const name of o.modeFiles) {
      if (name === o.set.set.bead) continue;
      if (!model.files[name]) ctx.v.push({ rule: 'P1', file: label(name), reason: `missing (mode ${o.packet.mode} requires ${o.modeFiles.join(', ')})`, fix: 'write it with the kg-work skill, then kg change lint' });
    }
  }
  for (const name of o.modeFiles) {
    const pf = model.files[name];
    if (!pf || (ctx.planning && name === model.evidenceName)) continue; // planning judges no proof file
    ctx.v.push(...checkStructure(pf, o.set.roles[name], idKindsOf(o.set), projectRefPrefix(o.project.kgDir)).map(x => ({ ...x, fix: 'write the section, then kg change lint' })));
    ctx.v.push(...checkPlaceholders(pf, placeholderSource(o.set, name)));
  }
  const account = o.set.set.account;
  if (ctx.complete && account && o.set.roles[account] && o.set.texts[account] !== undefined) {
    // the account file is not a packet slot: only `--complete` reads it; a packet made before it existed gets it written here
    const written = ensureAccountFile(o);
    if (written) ctx.info.push(`info: ${label(account)} did not exist and was written from the template`);
    const text = readFileSync(join(o.dir, label(account)), 'utf-8');
    const pf = parseFile(account, text, o.set.roles[account]);
    const fix = `write the account in ${label(account)} (the written part of the PR body), then kg change lint --complete`;
    // a file just written, or one that still holds every placeholder of the template, is one problem: not written yet (not one line per placeholder)
    const tokens = [...new Set((o.set.texts[account] ?? '').match(/<[^<>\n]+>/g) ?? [])];
    const untouched = written || (tokens.length > 0 && tokens.every(t => text.includes(t)));
    if (untouched) {
      ctx.v.push(...checkStructure(pf, o.set.roles[account], idKindsOf(o.set), projectRefPrefix(o.project.kgDir)).map(x => ({ ...x, fix })));
      ctx.v.push({ rule: 'P3', file: label(account), line: 1, reason: `${label(account)} is not written yet`, fix });
    } else {
      ctx.v.push(...[...checkStructure(pf, o.set.roles[account], idKindsOf(o.set), projectRefPrefix(o.project.kgDir)), ...checkPlaceholders(pf, placeholderSource(o.set, account))].map(x => ({ ...x, fix })));
      const risk = (o.set.roles[account].sections ?? []).find(x => x.role === 'risks');
      const pFile = fileOfRole(o, 'problems'); const rFile = fileOfRole(o, 'requirements');
      if (risk && pFile && rFile) ctx.v.push(...checkRisks(text, label(account), { heading: risk.heading, none: risk.none_text ?? '', problemsFile: label(pFile), requirementsFile: label(rFile) }, ids(model.byRole.problems), ids(model.byRole.requirements)));
    }
  }
  if (ctx.complete) {
    ctx.info.push(...stampDrift(o, model.bead?.contentSha256 ?? null));
  }
}

function rulesI(ctx: Ctx): void {
  const files = ctx.o.modeFiles.filter(n => !(ctx.planning && n === ctx.model.evidenceName)).map(n => ctx.model.files[n]).filter((x): x is ParsedFile => !!x);
  const present = (role: string) => { const f = fileOfRole(ctx.o, role); return !!f && !!ctx.model.files[f]; };
  ctx.v.push(...checkIds(files, ctx.o.set, present));
}


const inScope = (o: Opened, id: string) => o.packet.scope.length === 0 || o.packet.scope.includes(id);

/** C7: a task serves at least one evidence item, else nothing makes its tick prove anything. */
const servesEvidence = (t: Item, evidence: Item[]): boolean => t.refs.some(r => evidence.some(e => e.id === r));
const noEvidenceViolation = (t: Item): Violation => ({ rule: 'C7', file: t.file, line: t.line, item: t.id, reason: 'serves no evidence item, so its tick would prove nothing', fix: 'end the task with the (EV-n) it produces, or merge it into a task that does' });

const ID_FORM = /^[A-Z]+-\d+(?:\.\d+)?$/;
const ID_SHAPED = /^[A-Z]+-\S+$/;

/** Why an item with no ids serves nothing: the words its closing brackets hold, when it ends with a bracket group. */
function servesNothingReason(text: string): string {
  const m = /\(([^()]*)\)\s*$/.exec(text);
  const parts = m ? m[1].split(',').map(x => x.trim()).filter(Boolean) : [];
  if (!m || parts.length === 0) return 'serves nothing';
  const group = `(${m[1].trim()})`;
  const shaped = parts.filter(p => ID_SHAPED.test(p));
  if (shaped.length === 0) return `its closing brackets ${group} name no id; name the ids it serves, such as (AC-1)`;
  const bad = parts.filter(p => !ID_FORM.test(p));
  const valid = parts.filter(p => ID_FORM.test(p));
  return `its closing brackets ${group} hold ${bad.join(', ')}, which are not ids; keep only ids, such as (${valid.length ? valid.join(', ') : `${shaped[0].split('-')[0]}-1`})`;
}

function rulesC(ctx: Ctx): void {
  const { o, model } = ctx;
  const R = model.byRole.requirements ?? [];
  const E = model.byRole.edge_cases ?? [];
  const EV = model.byRole.evidence_required ?? [];
  const T = model.byRole.tasks ?? [];
  if (canRun(ctx, 'C1')) for (const ac of model.byRole.acceptance_criteria ?? []) {
    if (inScope(o, ac.id) && !R.some(r => r.refs.includes(ac.id))) ctx.v.push({ rule: 'C1', file: ac.file, item: ac.id, reason: 'no requirement serves it', fix: `add a requirement ending with (${ac.id}), or take ${ac.id} out of the packet's scope` });
  }
  for (const it of model.byId.values()) {
    if ((listDeclOf(o.set, it.role)?.serves ?? []).length && it.refs.length === 0) ctx.v.push({ rule: 'C2', file: it.file, item: it.id, reason: servesNothingReason(it.text) });
  }
  if (canRun(ctx, 'C3')) for (const br of model.byRole.business_rules ?? []) {
    if (inScope(o, br.id) && !R.some(r => r.refs.includes(br.id))) ctx.v.push({ rule: 'C3', file: br.file, item: br.id, reason: 'nothing implements it' });
  }
  if (canRun(ctx, 'C4')) {
    for (const r of R) if (evidenceFor(r.id, model).length === 0) ctx.v.push({ rule: 'C4', file: r.file, item: r.id, reason: 'no evidence item proves it' });
    for (const e of E) if (!EV.some(ev => ev.refs.includes(e.id))) ctx.v.push({ rule: 'C4', file: e.file, item: e.id, reason: 'no evidence item covers it' });
  }
  if (canRun(ctx, 'C5')) for (const x of [...R, ...EV]) {
    if (!T.some(t => t.refs.includes(x.id))) ctx.v.push({ rule: 'C5', file: x.file, item: x.id, reason: 'no task produces it' });
  }
  if (canRun(ctx, 'C7')) for (const t of T) {
    if (!servesEvidence(t, EV)) ctx.v.push(noEvidenceViolation(t));
  }
  if (!ctx.planning && canRun(ctx, 'C6') && model.evidenceName) {
    const pf = model.files[model.evidenceName];
    const table = pf?.tables.find(t => t.role === 'evidence_table');
    const f = label(model.evidenceName);
    const expected = computeRows(o, model, [], '').map(r => r.id);
    const seen = new Set<string>();
    for (const row of table?.rows ?? []) {
      if (!row.id) { ctx.v.push({ rule: 'C6', file: f, line: row.line, reason: `row "${row.cells[0] ?? ''}" has no id` }); continue; }
      if (seen.has(row.id)) ctx.v.push({ rule: 'C6', file: f, line: row.line, reason: `row ${row.id} appears twice` });
      else if (!expected.includes(row.id)) ctx.v.push({ rule: 'C6', file: f, line: row.line, reason: `row ${row.id} matches no item it should list` });
      seen.add(row.id);
    }
    for (const id of expected) if (!seen.has(id)) ctx.v.push({ rule: 'C6', file: f, reason: `no row for ${id}`, fix: 'kg change evidence sync' });
  }
}

function rulesB(ctx: Ctx): void {
  const { o, model } = ctx;
  if (!o.packet.bead.ref || !model.bead) {
    ctx.v.push({ rule: 'B1', file: 'packet.json', reason: `bead ${o.packet.bead.ref || '(none)'} not found`, fix: 'create it with issue_create, or kg change new --bead <ref>' });
    ctx.info.push('info: B3 B4 C1 C3 skipped: the bead cannot be read');
    return;
  }
  const epic = model.files[o.set.set.bead];
  if (!epic) return;
  const epicIds = new Set(epic.items.map(i => i.id));
  for (const id of o.packet.scope) if (!epicIds.has(id)) ctx.v.push({ rule: 'B3', file: 'packet.json', reason: `scope names ${id}, which the bead does not have` });
  if (o.packet.scope.length) {
    const carried = new Set(o.packet.related.flatMap(r => r.carries));
    for (const it of epic.items) {
      if (it.role !== 'acceptance_criteria' && it.role !== 'business_rules') continue;
      if (!o.packet.scope.includes(it.id) && !carried.has(it.id)) ctx.v.push({ rule: 'B4', file: 'packet.json', reason: `${it.id} is outside the scope and no related change carries it`, fix: "add it to a related entry's carries, or to the scope" });
    }
  }
}


const SOURCE_FIELDS: Record<string, Array<[string, 'string' | 'number']>> = {
  kg: [['id', 'string'], ['category', 'string'], ['lifecycle', 'string'], ['confidence', 'number']],
  life: [['id', 'string']], arch: [['path', 'string']], ticket: [['url', 'string']], human: [['by', 'string'], ['at', 'string']],
};

/**
 * G2 (knowle-5rcv8aq R-10): after a merge with named commits an architecture source exists when the tip holds it, whatever the folder
 * holds. The folder is asked only for a path git does not track there: such a file is in no commit, so the tip cannot show it.
 */
function archSourceExists(ctx: Ctx, path: string): boolean {
  const { o, diff } = ctx;
  const held = existsSync(join(o.project.projectDir, path));
  if (!diff?.merged || 'why' in diff.merged) return held;
  // below the project's folder only: `fileAtRev` would fall back to the same path at the top of the repository
  if (git(o.project.workDir, ['cat-file', '-e', `${readCommits(diff).head}:./${path}`]).status === 0) return true;
  return held && git(o.project.projectDir, ['ls-files', '--', path]).stdout.trim() === '';
}

function rulesG(ctx: Ctx): void {
  const { o, model } = ctx;
  if (o.packet.grounding.kg !== 'used') ctx.info.push(`info: packet.json grounding.kg is "${o.packet.grounding.kg}": no KG source was used`);
  const path = join(o.dir, 'sources.json');
  if (!existsSync(path)) return;
  let src: Record<string, Array<Record<string, unknown>>>;
  try { src = JSON.parse(readFileSync(path, 'utf-8')); }
  catch (e) { ctx.v.push({ rule: 'G2', file: 'sources.json', reason: `does not parse: ${(e as Error).message}` }); return; }
  for (const [id, entries] of Object.entries(src)) {
    (Array.isArray(entries) ? entries : []).forEach((e, n) => {
      const kind = String(e.kind ?? '');
      const fields = SOURCE_FIELDS[kind];
      if (!fields) { ctx.v.push({ rule: 'G2', file: 'sources.json', item: id, reason: `entry ${n + 1} has kind "${kind}", which is unknown` }); return; }
      for (const [field, type] of fields) if (typeof e[field] !== type) ctx.v.push({ rule: 'G2', file: 'sources.json', item: id, reason: `a ${kind} source needs ${field}` });
      if (kind === 'arch' && typeof e.path === 'string' && !archSourceExists(ctx, e.path)) ctx.v.push({ rule: 'G2', file: 'sources.json', item: id, reason: `${e.path} does not exist` });
    });
  }
  if (!canRun(ctx, 'G3')) return;
  const min = Number(getSetting(o.settings, 'pr.grounding.min_confidence') ?? 0.5);
  for (const it of [...(model.byRole.business_rules ?? []), ...(model.byRole.requirements ?? [])]) {
    const entries = src[it.id] ?? [];
    if (entries.some(e => e.kind === 'human')) continue;
    for (const e of entries.filter(x => x.kind === 'kg')) {
      const conf = Number(e.confidence);
      const why = e.lifecycle === 'hypothesis' ? `is a hypothesis (confidence ${conf.toFixed(2)})`
        : e.lifecycle === 'refuted' ? `is refuted (confidence ${conf.toFixed(2)})`
        : conf < min ? `has confidence ${conf.toFixed(2)}, below ${min}` : '';
      if (why) ctx.v.push({ rule: 'G3', file: it.file, item: it.id, reason: `source ${String(e.id)} ${why} and no person confirmed it` });
    }
  }
}



/** A file at a revision: relative to the project folder first, else from the repository top (a project in a sub-folder cites `.github/...`). */
export function fileAtRev(root: string, path: string, rev: string): string | null {
  const r = git(root, ['show', `${rev}:./${path}`]);
  if (r.status === 0) return r.stdout;
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (top.status !== 0) return null;
  const r2 = git(top.stdout.trim(), ['show', `${rev}:${path}`]);
  return r2.status === 0 ? r2.stdout : null;
}
const headFile = fileAtRev;

/**
 * The script a package command runs and the folder option it names (flow-faults BR-5, BR-6). null: not of the form
 * "program, options, then test or run with a script's name". 'unchecked': kg cannot tell which package.json counts.
 * Only what the program itself accepts counts; words after a lone `--` belong to the script.
 */
function packageCommand(words: string[]): { program: string; folder: string | null; script: string } | 'unchecked' | null {
  const [program, ...rest] = words;
  if (program !== 'npm' && program !== 'pnpm' && program !== 'yarn') return null;
  const dashes = rest.indexOf('--');
  const args = dashes < 0 ? rest : rest.slice(0, dashes);
  let script: string | null = null;
  let run = false;
  let unclear = false;
  const folders: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    const eq = w.startsWith('--') || (program === 'npm' && w.startsWith('-')) ? w.indexOf('=') : -1; // npm also reads -C=X and -w=X
    const name = eq < 0 ? w : w.slice(0, eq);
    const value = (): string => (eq < 0 ? args[++i] ?? '' : w.slice(eq + 1));
    const before = script === null; // for pnpm and yarn, what follows the script's name belongs to the script
    if (program === 'npm' && (name === '--prefix' || name === '-C')) folders.push(value());
    else if (program === 'pnpm' && (name === '--dir' || name === '-C')) { if (!before) unclear = true; folders.push(value()); }
    else if (program === 'yarn' && name === '--cwd') { if (i !== 0) unclear = true; folders.push(value()); }
    else if (program === 'npm' && ['-w', '--workspace', '-ws', '--workspaces'].includes(name)) { unclear = true; if (name === '-w' || name === '--workspace') value(); }
    else if (program !== 'npm' && before && ['-r', '--recursive', '-F', '--filter'].includes(name)) { unclear = true; if (name === '-F' || name === '--filter') value(); }
    else if (w.startsWith('-')) { if (before) unclear = true; }
    else if (!before) continue;
    else if (run) script = w;
    else if (w === 'test') script = 'test';
    else if (w === 'run') run = true;
    else break;
  }
  if (script === null) return unclear && args.some(w => w === 'test' || w === 'run') ? 'unchecked' : null;
  if (unclear || folders.length > 1 || folders[0] === '') return 'unchecked';
  return { program, folder: folders[0] ?? null, script };
}

export type ScriptCheck = { kind: 'none' | 'unchecked' | 'ok' } | { kind: 'problem'; reason: string };

/** Rule X4 for a package script: the package.json of the folder the command names, taken from the project folder, in the git tree at `rev`. */
export function packageScriptCheck(root: string, rev: string, words: string[], read = new Map<string, string | null>()): ScriptCheck {
  const c = packageCommand(words);
  if (c === null) return { kind: 'none' };
  if (c === 'unchecked') return { kind: 'unchecked' };
  const shown = c.folder === null ? 'package.json' : posix.join(c.folder, 'package.json');
  let path = 'package.json';
  if (c.folder !== null) {
    path = posix.join(git(root, ['rev-parse', '--show-prefix']).stdout.trim(), c.folder, 'package.json');
    if (posix.isAbsolute(c.folder) || path.startsWith('../')) return { kind: 'unchecked' }; // outside the repository
    const parts = path.split('/');
    const linked = parts.some((_, i) => git(root, ['ls-tree', '--full-tree', rev, '--', parts.slice(0, i + 1).join('/')]).stdout.startsWith('120000'));
    if (linked) return { kind: 'unchecked' };
  }
  const key = c.folder === null ? '' : path; // the project's own file is read with headFile; `--prefix ..` can name the same path and is another file
  let text = read.get(key);
  if (text === undefined) {
    // a named folder is never looked up at the top of the repository, as headFile would do
    const named = c.folder === null ? null : git(root, ['show', `${rev}:${path}`]);
    text = named ? (named.status === 0 ? named.stdout : null) : headFile(root, path, rev);
    read.set(key, text);
  }
  if (text === null && c.folder !== null) return c.program === 'yarn' ? { kind: 'unchecked' } : { kind: 'problem', reason: `no ${shown} at the head` }; // yarn looks in the folders above
  let scripts: Record<string, unknown> = {};
  try { scripts = JSON.parse(text ?? '{}').scripts ?? {}; } catch { /* no scripts */ }
  return c.script in scripts ? { kind: 'ok' } : { kind: 'problem', reason: `${shown} has no script "${c.script}"` };
}


/** The makefile GNU make reads at `rev`: the first of GNUmakefile, makefile, Makefile that git tracks there (the git tree, never the disk, so a case-insensitive disk cannot change the answer). All three names are tried in the project folder before the top of the repository, as make never looks in a parent folder. */
export function makefileAtRev(root: string, rev: string): { name: string; text: string } | null {
  const top = git(root, ['rev-parse', '--show-toplevel']);
  const places: Array<() => (name: string) => string | null> = [
    () => name => { const r = git(root, ['show', `${rev}:./${name}`]); return r.status === 0 ? r.stdout : null; },
    () => name => { if (top.status !== 0) return null; const r = git(top.stdout.trim(), ['show', `${rev}:${name}`]); return r.status === 0 ? r.stdout : null; },
  ];
  for (const place of places) {
    const read = place();
    for (const name of ['GNUmakefile', 'makefile', 'Makefile']) {
      const text = read(name);
      if (text !== null) return { name, text };
    }
  }
  return null;
}

/**
 * X1 (file missing, or a line past its end) or X2 (test name not in the file) for one citation, given the cited file's text at `where`; null when it holds.
 * A file missing from the commit but present in the working folder `root` is named as such (not committed), not as missing.
 */
function citationIssue(c: Citation, text: string | null, where: string, root: string): { rule: 'X1' | 'X2'; reason: string; fix?: string } | null {
  if (c.kind === 'file') {
    if (text === null) {
      const onDisk = resolve(root, c.path);
      if (isAbsolute(c.path) || (relative(root, onDisk) === '..' || relative(root, onDisk).startsWith('../'))) {
        if (existsSync(onDisk)) return { rule: 'X1', reason: `${c.path} is a path on this machine, which other readers cannot open at ${where}`, fix: 'write what the file shows into the bead and cite the bead (source: bead:<ref>), or commit the file and cite it by its path in the project' };
      } else if (existsSync(onDisk)) return { rule: 'X1', reason: `${c.path} is on this machine but not committed at ${where}`, fix: 'cite the bead instead (source: bead:<ref>), or commit the file' };
      return { rule: 'X1', reason: `${c.path} does not exist at ${where}` };
    }
    if (c.line && text.split('\n').length - (text.endsWith('\n') ? 1 : 0) < c.line) return { rule: 'X1', reason: `${c.path} has no line ${c.line} at ${where}` };
    return null;
  }
  return text === null || !text.includes(c.name ?? '') ? { rule: 'X2', reason: `no test named "${c.name}" in ${c.path} at ${where}` } : null;
}

const SPAN = /`([^`\n]+)`/g;
/** A placeholder of several words in a planned command (`<run id>`): its inner spaces are swapped for a mark so the splitter keeps it in one word. */
const SPACED_PLACEHOLDER = /<[A-Za-z0-9_-]+(?: [A-Za-z0-9_-]+)+>/g;
const SPACE_MARK = '\uE000';

/** X4 over the plan: the first backticked text of each proof line that holds white space is the command it promises (a line whose spans are all one word names files, not a command), judged by the shared check (its text only, never whether its files exist yet). */
function plannedProofCommands(ctx: Ctx, root: string): void {
  let proofCtx: ReturnType<typeof makeProofContext> | undefined;
  for (const it of ctx.model.byRole.evidence_required ?? []) {
    const spans = [...it.text.matchAll(SPAN)].map(m => m[1]);
    const span = spans.find(x => /\s/.test(x));
    if (span === undefined) continue;
    let words: string[];
    try { words = splitCommand(span.trim().replace(SPACED_PLACEHOLDER, m => m.replaceAll(' ', SPACE_MARK))).map(w => w.replaceAll(SPACE_MARK, ' ')); }
    catch { ctx.v.push({ rule: 'X4', file: it.file, line: it.line, item: it.id, reason: 'command cannot be split', fix: 'write the command with plain spaces and double quotes only' }); continue; }
    const head = ctx.diff ? readCommits(ctx.diff).head : 'HEAD';
    proofCtx ??= makeProofContext(root, head);
    for (const p of checkProofCommand({ mode: 'lint', root, head, words, ctx: proofCtx, planned: true })) {
      ctx.v.push({ rule: 'X4', file: it.file, line: it.line, item: it.id, reason: formatProofProblem(p), fix: p.fix });
    }
  }
}

function rulesX(ctx: Ctx): void {
  const { o, model } = ctx;
  const root = o.project.workDir;
  if (!ctx.planning && ctx.diff?.empty) ctx.v.push({ rule: 'X0', file: 'change', reason: 'no difference between the merge base and the head' });
  for (const name of o.modeFiles) {
    const pf = model.files[name];
    if (!pf || (ctx.planning && name === model.evidenceName)) continue;
    // The Epic is written before the change, so its citations describe the merge base (a path missing there is read at the
    // head: a file the change adds); every other file describes the result, read at the head. No diff: HEAD, as before.
    const isEpic = name === o.set.set.bead;
    const diff = ctx.diff && readCommits(ctx.diff);
    const head = diff?.head ?? 'HEAD';
    const h7 = diff ? head.slice(0, 7) : 'HEAD';
    for (const c of pf.citations) {
      let text: string | null;
      let where: string;
      if (isEpic && diff) {
        const b7 = diff.base.slice(0, 7);
        text = headFile(root, c.path, diff.base);
        where = `the merge base ${b7}`;
        if (text === null) {
          text = headFile(root, c.path, head);
          where = text === null ? `the merge base ${b7} or the head ${h7}` : `the head ${h7}`;
        }
      } else {
        text = headFile(root, c.path, head);
        where = diff ? `the head ${h7}` : 'HEAD';
      }
      const issue = citationIssue(c, text, where, root);
      if (!issue) continue;
      // BR-5: the plan cites tests its tasks will add; only the complete lint, which judges the finished change, fails them (the Epic describes the merge base, so it keeps the violation)
      if (issue.rule === 'X2' && !ctx.complete && !isEpic) ctx.info.push(`info: X2 ${pf.label}${c.item ? ` ${c.item}` : ''}: ${issue.reason}; accepted until --complete: a task will add it`);
      else ctx.v.push({ rule: issue.rule, file: pf.label, item: c.item ?? undefined, reason: issue.reason, fix: issue.fix });
    }
  }
  plannedProofCommands(ctx, root);
  if (ctx.planning || !model.evidenceName || !canRun(ctx, 'X3')) return;
  const ledger = loadLedger(o.dir);
  ctx.records = ledger.records;
  const evLabel = label(model.evidenceName);
  for (const b of ledger.bad) { ctx.v.push({ rule: 'X3', file: b.file, reason: b.reason }); ctx.ledgerBroken = true; }
  // U6b: an attached file must still be what was recorded; a file missing on this machine is an info line, a changed one is X3.
  for (const rec of ledger.records.filter(r => r.kind === 'file')) {
    const name = rec.file_name ?? '';
    const p = evidenceFilePath(o.dir, rec);
    if (!p) { ctx.v.push({ rule: 'X3', file: `runs/${rec.id}.json`, reason: `file ${rec.id} names ${name}, which is not a file of the packet's evidence folder` }); ctx.ledgerBroken = true; continue; }
    if (!existsSync(p)) { ctx.info.push(`info: X3 ${name} (file ${rec.id}) is not on this machine; its record stands`); continue; }
    if (statSync(p).size !== rec.file_bytes || hashFile(p) !== rec.file_sha256) { ctx.v.push({ rule: 'X3', file: name, reason: `file ${rec.id}: the file changed after it was attached`, fix: 'attach the file again: kg change evidence attach' }); ctx.ledgerBroken = true; }
  }
  const known = new Map(ledger.records.map(r => [r.id, r]));
  const cited: RunRecord[] = [];
  for (const row of model.files[model.evidenceName]?.tables.find(t => t.role === 'evidence_table')?.rows ?? []) {
    for (const m of (row.byRole.evidence ?? '').matchAll(/\b(run|manual|attached):(r-[0-9a-f]{8})\b/g)) {
      const rec = known.get(m[2]);
      if (!rec) { ctx.v.push({ rule: 'X3', file: evLabel, item: row.id ?? undefined, reason: `${m[1]} ${m[2]} is not in the ledger` }); ctx.ledgerBroken = true; }
      else if (!cited.includes(rec)) cited.push(rec);
    }
  }
  // X4 judges the command's text and the head tree only (never the working tree), so every machine reaches the same verdict
  const x4Head = ctx.diff ? readCommits(ctx.diff).head : 'HEAD';
  const x4Runs = canRun(ctx, 'X4') ? cited.filter(r => r.kind === 'run') : [];
  // the head tree, the makefile and each package.json are read once per lint, not once per run or per word
  const proofCtx = x4Runs.length > 0 ? makeProofContext(root, x4Head) : null;
  let mkCache: { name: string; text: string } | null | undefined;
  const packages = new Map<string, string | null>();
  for (const rec of x4Runs) {
    let words: string[];
    try { words = splitCommand(rec.command ?? ''); }
    catch { ctx.v.push({ rule: 'X4', file: evLabel, item: rec.id, reason: 'command cannot be split', fix: 'record the run again: kg change evidence run' }); continue; }
    const undecided = (): void => { ctx.info.push(`info: X4 ${evLabel} ${rec.id}: "${rec.command}" is not checked`); };
    const problems = checkProofCommand({ mode: 'lint', root, head: x4Head, words, ctx: proofCtx ?? undefined });
    for (const p of problems) ctx.v.push({ rule: 'X4', file: evLabel, item: rec.id, reason: formatProofProblem(p), fix: p.fix });
    if (problems.length > 0) continue;
    if (words[0] === 'make') {
      if (mkCache === undefined) mkCache = makefileAtRev(root, x4Head);
      const mk = mkCache?.text ?? '';
      const redirected = words.some(w => /^(-C|-f|--directory|--file|--makefile)/.test(w));
      if (redirected || /^\s*-?(include|sinclude)\s/m.test(mk)) { undecided(); continue; }
      const target = words.slice(1).find(w => !w.startsWith('-') && !w.includes('='));
      if (target && !new RegExp(`^([^:\\n]*\\s)?${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`, 'm').test(mk)) ctx.v.push({ rule: 'X4', file: evLabel, item: rec.id, reason: mkCache ? `${mkCache.name} has no target "${target}"` : `no makefile is tracked at the head, so no target "${target}"` });
    } else {
      const check = packageScriptCheck(root, x4Head, words, packages);
      if (check.kind === 'unchecked') undecided();
      else if (check.kind === 'problem') ctx.v.push({ rule: 'X4', file: evLabel, item: rec.id, reason: check.reason });
    }
    // any other first word is a program found on PATH or a path word checked above: accepted without a line
  }
  if (canRun(ctx, 'X5')) for (const it of model.items) {
    for (const c of (model.files[it.file.replace(/\.md$/, '')]?.citations ?? []).filter(x => x.kind === 'test' && x.item === it.id)) {
      const ids = it.role === 'requirements' ? evidenceFor(it.id, model).map(e => e.id) : [it.id];
      const cmds = ids.flatMap(id => latestProofs(id, ledger.records)).map(p => p.command ?? '');
      if (!cmds.some(cmd => cmd.includes(c.path))) ctx.info.push(`info: X5 ${it.file} ${it.id}: cites ${c.path}, but its runs (${cmds.join('; ') || 'none'}) do not name it`);
    }
  }
}


function noteIds(pf: ParsedFile): Set<string> {
  const notes = sectionOf(pf, 'notes');
  const ids = new Set<string>();
  for (const b of notes?.body ?? []) { const m = /^- \[([A-Z]+-\d+(?:\.\d+)?)\]\s+\S/.exec(b.text); if (m) ids.add(m[1]); }
  return ids;
}

function rulesE(ctx: Ctx): void {
  const { o, model } = ctx;
  if (!model.evidenceName || !canRun(ctx, 'E1')) return;
  if (ctx.ledgerBroken) { ctx.info.push('info: E rules skipped: the ledger fails X3'); return; }
  const pf = model.files[model.evidenceName] as ParsedFile;
  const f = label(model.evidenceName);
  const table = evidenceTable(o, model);
  const pt = pf.tables.find(t => t.role === 'evidence_table');
  if (!table || !pt) return;
  const wordToKey = new Map(Object.entries(table.status_words ?? {}).map(([k, w]) => [w, k]));
  const fileStatus = new Map(pt.rows.filter(r => r.id).map(r => [r.id as string, wordToKey.get(r.byRole.status ?? '') ?? 'unknown']));
  const ledger = loadLedger(o.dir);
  const records = ledger.records;
  const tr = sectionOf(pf, 'test_result');
  const trBody = (tr?.body ?? []).map(b => b.text);
  while (trBody.length && !trBody[trBody.length - 1].trim()) trBody.pop();
  const synced = DIFF_LINE.exec(trBody[0] ?? '');

  // E1
  if (!synced) ctx.v.push({ rule: 'E1', file: f, reason: 'test result section has no Diff hash line', fix: 'kg change evidence sync' });
  else {
    if (ctx.diff && synced[1] !== ctx.diff.hash) ctx.v.push({ rule: 'E1', file: f, line: tr?.headingLine, reason: `test result is for diff ${shortHash(synced[1])}, the change is now ${shortHash(ctx.diff.hash)}`, fix: 'kg change evidence sync' });
    const expected = new Map(computeRows(o, model, records, synced[1]).map(r => [r.id, r]));
    for (const row of pt.rows) {
      const want = row.id ? expected.get(row.id) : undefined;
      if (!want) continue; // C6 owns extra and missing rows
      if (rowFault(table, row.byRole, want)) ctx.v.push({ rule: 'E1', file: f, line: row.line, item: row.id ?? undefined, reason: 'table differs from the ledger', fix: 'kg change evidence sync' });
    }
    const fault = testResultFault(trBody.slice(1), records, ledger.retired, synced[1]);
    if (fault) ctx.v.push({ rule: 'E1', file: f, line: tr?.headingLine, reason: fault, fix: 'kg change evidence sync' });
  }
  // U6b: the evidence-files table is exactly the ledger's attached files
  const filesDecl = evidenceFilesTable(o, model);
  const ft = pf.tables.find(t => t.role === 'evidence_files');
  if (filesDecl && ft) {
    const want = fileProofs(records).map(p => fileCells(filesDecl, p));
    const have = ft.rows.map(r => filesDecl.columns.map(c => r.byRole[c.role] ?? ''));
    if (JSON.stringify(have) !== JSON.stringify(want)) ctx.v.push({ rule: 'E1', file: f, line: ft.headerLine, reason: 'evidence files table differs from the ledger', fix: 'kg change evidence sync' });
  }

  // E2
  if (ctx.diff && canRun(ctx, 'E2')) {
    const now = ctx.diff.hash;
    for (const row of computeRows(o, model, records, now)) {
      if (fileStatus.get(row.id) !== 'pass') continue;
      const proofs = row.derived ? row.evIds.flatMap(id => latestProofs(id, records)) : row.proofs;
      if (proofs.length === 0) { ctx.v.push({ rule: 'E2', file: f, item: row.id, reason: 'has no captured proof' }); continue; }
      for (const p of proofs) {
        const rowIds = row.derived ? row.evIds.join(',') : row.id;
        const fix = p.kind === 'file' ? `kg change evidence attach --row ${rowIds} --steps "<replay steps>" <file>` : `kg change evidence run --row ${rowIds} -- ${p.command ?? '<command>'}`;
        const j = proofState(p, now, proofHead(o.project.workDir, o.packet, ctx.diff, p.ci_head_sha));
        if (j.state !== 'ok') ctx.v.push({ rule: 'E2', file: f, item: row.id, reason: j.reason, fix: failFix(p, j.state, fix, rowIds) });
        else if (p.old_code && p.kind === 'run' && p.diff_hash === now) ctx.v.push({ rule: 'E2', file: f, item: row.id, reason: `run ${p.id} is an old-code run made on the final code (diff ${shortHash(now)}), so it shows no old code`, fix: `record it on the commit before the fix, or kg change evidence retire ${p.id} --reason TEXT` });
      }
    }
  }

  // weak proof (info only): a row whose only proofs for the current diff are runs that captured no output show nothing a reviewer can read
  if (ctx.diff) {
    const now = ctx.diff.hash;
    for (const row of computeRows(o, model, records, now)) {
      if (row.derived) continue;
      const current = row.proofs.filter(p => p.diff_hash === now);
      if (current.length > 0 && current.every(p => p.kind === 'run' && !(p.tail ?? '').trim())) {
        ctx.info.push(`info: weak proof: ${row.id} is shown only by runs that captured no output (${current.map(p => `run:${p.id}`).join(', ')}) | fix: run a command that prints what it checked, or kg change evidence attach --row ${row.id} --steps "<replay steps>" <file>`);
      }
    }
  }

  // E3
  const rep = sectionOf(pf, 'reproduce_failure');
  if (rep && canRun(ctx, 'E3')) {
    const text = rep.body.map(b => b.text).join('\n');
    const fails = [...fileStatus].filter(([, s]) => s === 'fail').map(([id]) => id);
    for (const id of fails) if (!text.includes(`[${id}]`)) ctx.v.push({ rule: 'E3', file: f, item: id, reason: 'status is fail and no reproduction is given' });
    const none = rep.decl.none_text;
    const lines = rep.body.map(b => b.text.trim()).filter(Boolean);
    const bare = lines.length >= 2 && lines[0].startsWith('```') && lines[lines.length - 1] === '```' ? lines.slice(1, -1).join('\n') : lines.join('\n');
    if (fails.length === 0 && none !== undefined && bare !== none) ctx.v.push({ rule: 'E3', file: f, line: rep.headingLine, reason: `no row fails, so the reproduce section must be "${none}"` });
  }

  const notes = noteIds(pf);
  const tasks = model.byRole.tasks ?? [];
  // E4 (without --complete only)
  if (!ctx.complete && canRun(ctx, 'E4')) for (const t of tasks.filter(x => x.checked)) {
    const isRequirement = (ref: string): boolean => (model.byRole.requirements ?? []).some(r => r.id === ref);
    for (const ref of t.refs) {
      if (fileStatus.get(ref) !== 'not_proven' || notes.has(ref)) continue;
      if (!isRequirement(ref)) { ctx.v.push({ rule: 'E4', file: t.file, item: t.id, reason: `ticked, but ${ref} has no captured proof` }); continue; }
      // a requirement waits for each of its rows: it is the ticked task's fault only for a row no open task serves (knowle-frcnol9 R-4)
      const rows = evidenceFor(ref, model);
      if (rows.length === 0) { ctx.v.push({ rule: 'E4', file: t.file, item: t.id, reason: `ticked, but ${ref} has no captured proof` }); continue; } // no row can wait: the old reason
      const orphan = rows.find(ev => fileStatus.get(ev.id) === 'not_proven' && !notes.has(ev.id) && !tasks.some(u => u.checked === false && u.refs.includes(ev.id)));
      if (orphan) ctx.v.push({ rule: 'E4', file: t.file, item: t.id, reason: `ticked, but ${ref} waits for ${orphan.id} and no open task serves it` });
    }
  }
  // E5
  if (ctx.complete && canRun(ctx, 'E5')) for (const t of tasks.filter(x => x.checked === false)) ctx.v.push({ rule: 'E5', file: t.file, item: t.id, reason: 'not done; keep the change a draft until it is' });
  // E6
  if (canRun(ctx, 'E6')) {
    const part = (role: string) => pf.parts.find(p => p.role === role);
    const change = part('change_ref')?.value.replace(/`/g, '') ?? '';
    const wantChange = o.packet.change.url || o.packet.branch;
    if (change !== wantChange) ctx.v.push({ rule: 'E6', file: f, line: part('change_ref')?.line, reason: `change line holds ${change || '(nothing)'}, expected ${wantChange}` });
    const rel = part('related');
    const wantRel = renderRelated(o.packet);
    if (rel && rel.value !== wantRel) ctx.v.push({ rule: 'E6', file: f, line: rel.line, reason: `related line lists ${rel.value}, packet.json lists ${wantRel}` });
  }
  // E7
  if (ctx.complete && canRun(ctx, 'E7')) {
    const ciRows = new Set((model.byRole.evidence_required ?? []).filter(e => e.text.includes('gh run view')).map(e => e.id));
    for (const [id, s] of fileStatus) {
      if (s !== 'not_proven' || notes.has(id)) continue;
      if (ciRows.has(id)) ctx.v.push({ rule: 'E7', file: f, item: id, reason: `${id} waits for the pushed head`, fix: `push, wait for CI, then kg change evidence run --row ${id} -- gh run view <run id> --exit-status --json headSha,conclusion` });
      else ctx.v.push({ rule: 'E7', file: f, item: id, reason: 'not proven, and the notes do not say why', fix: `capture a proof, or add "- [${id}] not proven: <reason>" to the notes` });
    }
    for (const r of model.byRole.requirements ?? []) {
      const ids = [r.id, ...evidenceFor(r.id, model).map(e => e.id)];
      if (!ids.some(id => fileStatus.get(id) === 'pass')) ctx.v.push({ rule: 'E7', file: f, item: r.id, reason: 'no pass row proves it', fix: 'kg change evidence run --row <EV id> -- <command>' });
    }
  }
}

/** The raw text of an item's line (an item's text does not keep a trailing `(...)` group such as `(r-xxxxxxxx)`). */
const itemLine = (ctx: Ctx, it: Item): string => ctx.model.files[it.file.replace(/\.md$/, '')]?.lines[it.line - 1] ?? it.text;

/** The heading of the section that holds the `problems` list, read from the roles (never written here, PR5). */
const problemsHeading = (o: Opened): string => (o.set.roles[fileOfRole(o, 'problems') as string]?.sections ?? []).find(x => x.role === 'problems')?.heading ?? 'the problems section';

/**
 * E8 and E9 (BR-1: `--complete` only): the task file must tell what went wrong. E8: every failed run of the ledger (a
 * retired one is not in it) is named, by its id, by a Problems item. E9: every feedback key marked as acted on is named
 * by a task, an edge case, an evidence item or a Problems item.
 */
/**
 * X6 (`--complete` only, knowle-og86vs4 R-1): a proof file or replay steps that look like a secret stop the hand-over unless a
 * Problems item, after its `[PB-n] `, starts with the file's name (as it is after `evidence/`), a colon and a reason.
 * The scanner is the export warning's own (`secretPlaces`), so the warning and the gate never disagree.
 */
function ruleX6(ctx: Ctx): void {
  if (!ctx.complete || ctx.ledgerBroken || ctx.planning) return;
  const waivers = (ctx.model.byRole.problems ?? []).map(p => itemLine(ctx, p).replace(/^\s*[-*]\s*\[PB-\d+\]\s*/, ''));
  const problems = fileOfRole(ctx.o, 'problems');
  if (!problems) return; // no file declares a Problems list: no waiver is possible, and the rest of the rules skip as well
  const where = problemsHeading(ctx.o);
  for (const f of bodyFiles(ctx.o, ctx.records)) {
    const places = secretPlaces(f);
    if (!places.length) continue;
    const name = f.rel.replace(/^evidence\//, '');
    if (waivers.some(w => w.startsWith(`${name}:`) && /\S/.test(w.slice(name.length + 1)))) continue;
    ctx.v.push({ rule: 'X6', file: label(problems), reason: `${f.rel} looks like it holds a secret in ${places.join(' and ')}`, fix: `add "- [PB-n] ${name}: <why it is safe>" under ${where} in ${label(problems)}, or remove the secret, capture again and attach again` });
  }
}

function rulesH(ctx: Ctx): void {
  if (!ctx.complete) return;
  const { o, model } = ctx;
  if (ctx.ledgerBroken) { ctx.info.push('info: E8 skipped: the ledger fails X3'); return; }
  const problems = model.byRole.problems ?? [];
  if (canRun(ctx, 'E8')) {
    const file = label(fileOfRole(o, 'problems') as string);
    const where = problemsHeading(o);
    const named = problems.map(p => itemLine(ctx, p)).join('\n');
    // an old-code run is listed only when the shared judge says it failed (exit 0, 126, 127, 128 or more), a current-code run on any non-zero exit
    for (const r of ctx.records.filter(x => x.kind === 'run' && (x.old_code ? proofState(x, null).state === 'failed' : x.exit_code !== 0))) {
      if (named.includes(r.id)) continue;
      const note = `add "- [PB-n] <what failed and why> (${r.id})" under ${where} in ${file}, or kg change evidence retire ${r.id} --reason TEXT when the run itself was wrong`;
      ctx.v.push({ rule: 'E8', file, reason: `run ${r.id} exited ${r.exit_code} (${r.command}) and no problem item names it`, fix: r.old_code ? oldCodeFix(r) : `${note}${oldCodeHint(r, r.rows.join(','))}` });
    }
  }
  if (canRun(ctx, 'E9')) {
    const file = label(fileOfRole(o, 'problems') as string);
    const texts = ['tasks', 'edge_cases', 'evidence_required', 'problems'].flatMap(role => (model.byRole[role] ?? []).map(it => itemLine(ctx, it))).join('\n');
    for (const key of o.packet.feedback_marked ?? []) {
      if (!texts.includes(key)) ctx.v.push({ rule: 'E9', file, reason: `review finding ${key} was marked as handled and no task, edge case, evidence item or problem item mentions it`, fix: `say what was done about ${key} in a task, an edge case, an evidence item or a "- [PB-n] ..." line of ${file}` });
    }
  }
}

/** Every rule function, in output order. Tasks C7-C10 add theirs here. */
/** True when EVERY path the commit changes, read from the repository top level, is KG data of this project (sync files, attachments). */
export function commitIsKgDataOnly(projectDir: string, sha: string): boolean {
  const top = git(projectDir, ['rev-parse', '--show-toplevel']);
  const prefix = git(projectDir, ['rev-parse', '--show-prefix']);
  if (top.status !== 0 || prefix.status !== 0) return false;
  const changed = git(top.stdout.trim(), ['diff-tree', '--no-commit-id', '--name-only', '-z', '-r', '--root', sha]);
  if (changed.status !== 0) return false;
  const paths = changed.stdout.split('\0').filter(Boolean);
  return paths.length > 0 && paths.every(p => KG_DATA_PATHS.some(d => p.startsWith(`${prefix.stdout.trim()}${d}/`)));
}

/** B5 (links 6.1): every non-merge commit in <merge base>..HEAD names the bead, or one of its step beads (<ref>/<packet>/<T-id>, decision 6c0e065f), in a Refs: trailer. Both modes. A commit that changes only KG data paths (under .knowledge-graph/) is an info line. */
function ruleB5(ctx: Ctx): void {
  const { o } = ctx;
  if (getSetting(o.settings, 'pr.gate.require_bead_ref') === false) return;
  const ref = o.packet.bead.ref;
  if (!ref || !ctx.model.bead || !ctx.diff) return; // B1 and X0 report those
  const r = git(o.project.workDir, ['log', '--no-merges', `--format=${LOG_FORMAT}`, `${ctx.diff.range.base}..${ctx.diff.range.head}`]);
  if (r.status !== 0) { ctx.info.push(`info: B5 skipped: git log failed (${r.stderr.trim()})`); return; }
  const missing = `git rebase ${ctx.diff.range.base} --exec 'git log -1 --format="%(trailers:key=Refs,valueonly)" | grep -qw ${ref} || git commit --amend --no-edit --trailer "Refs: ${ref}"', then a force push`;
  for (const { sha, refs, body } of parseLog(r.stdout)) {
    const k = refsCase(body, refs, ref);
    if (k.kind === 'ok') continue;
    // outside the diff hash: KG data such as sync files
    if (commitIsKgDataOnly(o.project.workDir, sha)) { ctx.info.push(`info: B5 commit ${sha} changes only KG data paths of this project (under .knowledge-graph/); not judged`); continue; }
    if (k.kind === 'missing') { ctx.v.push({ rule: 'B5', file: `commit ${sha}`, reason: `no Refs: trailer names ${ref}`, fix: missing }); continue; }
    // knowle-j74is92, knowle-jlzmnf7: a Refs: line names the bead but git reads no trailer (it shares a paragraph with text, or another paragraph follows it)
    const head = git(o.project.workDir, ['rev-parse', ctx.diff.range.head]).stdout.trim().startsWith(sha);
    const d = describeCase(k, { ref, sha, head, coAuthored: /^Co-Authored-By:/mi.test(body), it: 'the Refs: line' });
    const why = k.kind === 'not-last' ? `a Refs: line names ${ref} but it is not in the last paragraph, so git does not read it as a trailer` : `a Refs: line names ${ref} but git does not read it as a trailer`;
    ctx.v.push({ rule: 'B5', file: `commit ${sha}`, reason: why, fix: `${d.fix}, then a force push` });
  }
}

const OLD_CODE_FIX = 'change the test until it fails on the old code, then record it again on the commit before the fix';
const oldCodeFix = (p: RunRecord): string => isServerQuestion(p)
  ? `run the test itself on the commit before the fix with --old-code, or attach the log of the red build with kg change evidence attach --old-code, then kg change evidence retire ${p.id} --reason TEXT` : OLD_CODE_FIX;
/** The suggestion that ends the fix of a current-code run with a non-zero exit: the run may have been meant to fail on the old code. None for a CI question: it never counts there. */
const oldCodeHint = (p: RunRecord, rows: string): string => (isServerQuestion(p) ? '' : `, or kg change evidence run --old-code --row ${rows} -- ${p.command ?? '<command>'} when the run was meant to fail on the old code`);
/** The fix of a proof that does not count: an old-code run that failed is a test to change; a current-code run with a non-zero exit may be an old-code run. */
function failFix(p: RunRecord, state: string, fix: string, rows: string): string {
  if (p.old_code && state === 'failed') return oldCodeFix(p);
  return p.kind === 'run' && !p.old_code && p.exit_code !== 0 ? `${fix}${oldCodeHint(p, rows)}` : fix;
}

/**
 * W4 and W5 for `tasks`, each judged as ticked. W4: a task serving an evidence_required item needs a latest proof that
 * passes and is not dirty; with `stale` also one captured for the current diff. W5: every blocker (the tasks of the
 * highest lower phase, plus `after`) is ticked.
 */
function checkTasks(ctx: Ctx, tasks: Item[], flags: { w4: boolean; w5: boolean; stale: boolean }): void {
  const all = ctx.model.byRole.tasks ?? [];
  // an item the evidence notes admit is not proven ("- [EV-4] not proven: why") is E4's and E7's business, as for E4
  const evFile = ctx.model.evidenceName ? ctx.model.files[ctx.model.evidenceName] : null;
  const admitted = evFile ? noteIds(evFile) : new Set<string>();
  const evidence = (ctx.model.byRole.evidence_required ?? []).filter(e => !admitted.has(e.id));
  if (flags.w4 && flags.stale && !ctx.diff && tasks.length) ctx.info.push('info: W4 staleness skipped: no diff hash');
  for (const t of tasks) {
    if (flags.w4) for (const ref of t.refs.filter(r => evidence.some(e => e.id === r))) {
      const fix = `kg change evidence run --row ${ref} -- <command>`;
      const proofs = latestProofs(ref, ctx.records);
      if (proofs.length === 0) { ctx.v.push({ rule: 'W4', file: t.file, line: t.line, item: t.id, reason: `serves ${ref}, which has no captured proof`, fix }); continue; }
      for (const p of proofs) {
        const j = proofState(p, flags.stale && ctx.diff ? ctx.diff.hash : null); // a tick judges the proof of the moment; staleness only at the final lint
        if (j.state !== 'ok') ctx.v.push({ rule: 'W4', file: t.file, line: t.line, item: t.id, reason: `${ref}: ${j.reason}`, fix: failFix(p, j.state, fix, ref) });
      }
    }
    if (flags.w5) {
      const lower = all.filter(x => x.phase !== null && t.phase !== null && x.phase < t.phase).map(x => x.phase as number);
      const prev = lower.length ? Math.max(...lower) : null;
      const blockers = [...new Set([...(prev === null ? [] : all.filter(x => x.phase === prev).map(x => x.id)), ...t.after])];
      for (const b of blockers.filter(id => all.some(x => x.id === id))) { // an unknown `after` id is I3's
        if (all.find(x => x.id === b)?.checked !== true) ctx.v.push({ rule: 'W5', file: t.file, line: t.line, item: t.id, reason: `ticked before its blocker ${b}`, fix: `tick ${b} first, or kg change tick ${t.id} --undo` });
      }
    }
  }
}

function rulesW(ctx: Ctx): void {
  const all = ctx.model.byRole.tasks ?? [];
  for (const t of all.filter(x => /\(after\b/i.test(x.text))) ctx.info.push(`info: W5 ${t.file}:${t.line} ${t.id}: "(after" in the task text is not a trailing "(after T-x)" group, so it orders nothing`);
  if (ctx.ledgerBroken) ctx.info.push('info: W4 skipped: the ledger fails X3');
  const ticked = all.filter(t => t.checked);
  const w4 = !ctx.ledgerBroken && canRun(ctx, 'W4');
  const w5 = canRun(ctx, 'W5');
  checkTasks(ctx, ticked, { w4, w5, stale: ctx.complete });
  // W6 (AC-5, `--complete` only): a tick made with no daemon left the task's step bead open; the Epic cannot close until it is closed
  const flagged = ticked.filter(t => ctx.o.packet.ticks?.[t.id]?.steps_open);
  if (ctx.complete && flagged.length) {
    const open = new Set(openStepsInSync(ctx.o.project.kgDir, ctx.o.packet.bead.ref, ctx.o.packet.id));
    for (const t of flagged) if (open.has(`${ctx.o.packet.bead.ref}/${ctx.o.packet.id}/${t.id}`)) ctx.v.push({ rule: 'W6', file: t.file, line: t.line, item: t.id, reason: 'ticked while no daemon closed its step bead, which is still open', fix: 'kg change todo sync inside a Claude Code session of this project' });
  }
}

/** What `kg pr tick` refuses on: W4 (with staleness) and W5 for ONE task, judged as ticked. Opened must be parsed. */
export function checkTick(o: Opened, task: Item, diff: DiffHash | null): { violations: Violation[]; info: string[] } {
  const ctx: Ctx = { o, model: o.model as PacketModel, complete: false, diff, v: [], info: [], ledgerBroken: false, records: loadLedger(o.dir).records };
  checkTasks(ctx, [task], { w4: canRun(ctx, 'W4'), w5: canRun(ctx, 'W5'), stale: true });
  // a tick needs a proof to rest on: a task that serves no evidence item cannot be ticked (C7, judged here for this task)
  const evidence = ctx.model.byRole.evidence_required ?? [];
  if (evidence.length && !servesEvidence(task, evidence)) ctx.v.push(noEvidenceViolation(task));
  return { violations: ctx.v, info: ctx.info };
}

/**
 * O0, O2, O3 (architecture gate 1, Epic knowle-8py7a86): with `modules.coverage` on, each source file the change adds or edits
 * has one owner per map folder, and the bead names the modules the change touches (O3 in the final lint only). Off = silent.
 */
function rulesO(ctx: Ctx): void {
  const { o } = ctx;
  if (!coverageOn(o.settings)) return;
  // knowle-5rcv8aq R-7: the map is read from the folder, which after a merge need not hold the change
  if (ctx.diff?.merged) { ctx.info.push('info: O rules skipped: the change is merged'); return; }
  const configured = getSetting(o.settings, 'pr.grounding.architect_docs');
  const root = o.project.workDir;
  try {
    const r = coverageLint({
      root, folders: architectDocFolders(root, Array.isArray(configured) ? configured.map(String) : []),
      range: ctx.planning || !ctx.diff ? null : { base: ctx.diff.range.base, head: ctx.diff.range.head },
      bead: ctx.model.bead ? { ref: ctx.model.bead.ref, modules: ctx.model.bead.modules } : null, complete: ctx.complete, sharedName: o.settings.names.shared,
    });
    ctx.v.push(...r.faults);
    ctx.info.push(...r.info);
  } catch (e) { ctx.info.push(`info: O rules skipped: ${(e as Error).message.split('\n')[0]}`); }
}

/** The graph setting from the shared file (a locked key), or null when it is absent or has no path. */
export function importGraphSetting(settings: Opened['settings']): GraphSetting | null {
  const v = getSetting(settings, 'modules.import_graph') as { path?: unknown; command?: unknown } | undefined;
  if (!v || typeof v.path !== 'string' || v.path === '') return null;
  return { path: v.path, command: typeof v.command === 'string' && v.command !== '' ? v.command : undefined };
}

/** D1 to D7 (`--complete` only, gate 2): D1, D2, D4, D5 for the modules the change touches; D3, D6, D7 always. The command is named, never run. */
function rulesBoundaries(ctx: Ctx): void {
  if (!ctx.complete || ctx.planning) return;
  const root = ctx.o.project.workDir;
  const folders = architectDocFolders(root, (getSetting(ctx.o.settings, 'pr.grounding.architect_docs') as string[]) ?? []);
  const setting = importGraphSetting(ctx.o.settings);
  if (!setting) { if (folders.length) ctx.info.push('info: boundaries check off: no modules.import_graph setting'); return; }
  if (!ctx.diff) return; // X0 reports it
  if (ctx.diff.merged) { ctx.info.push('info: D rules skipped: the change is merged'); return; } // the graph is the folder's (R-7)
  const { base, head } = ctx.diff.range;
  const changed = changedPaths(root, base, head);
  const run = runBoundaries({ root, folders, setting, candidates: changed, baseText: p => fileAtRev(root, p, base), changed });
  for (const f of run.faults) ctx.v.push({ rule: f.rule, file: f.file, line: f.line, reason: f.reason, fix: f.fix });
  ctx.info.push(...run.info);
}

/**
 * J1 to J6 (architecture gate 3, Epic knowle-qmv1pu3): with `modules.impact` on, each module the change touches has a verdict in
 * modules.md. Faults under `--complete`, info lines otherwise; none in planning (no diff), none when the diff hash failed (X0 says
 * so), none for a merged change (its diff is empty, so every row would read as stale).
 */
function rulesJ(ctx: Ctx): void {
  const { o, diff } = ctx;
  if (ctx.planning || !diff || !impactOn(o.settings)) return;
  const root = o.project.workDir;
  const paths = changedPaths(root, diff.range.base, diff.range.head);
  // a merged change: its range is empty, so every row would read as stale
  if (diff.merged) {
    ctx.info.push('info: J rules skipped: the change is merged');
    return;
  }
  try {
    for (const x of impactViolations(o, paths)) {
      if (ctx.complete) ctx.v.push(x); else ctx.info.push(`info: ${formatViolation(x)}; a fault from --complete`);
    }
  } catch (e) { ctx.info.push(`info: J rules skipped: ${(e as Error).message.split('\n')[0]}`); }
}

export const RULES: Array<(ctx: Ctx) => void> = [rulesK2P, rulesI, rulesC, rulesB, ruleB5, rulesG, rulesX, rulesE, rulesH, ruleX6, rulesW, rulesO, rulesBoundaries, rulesJ];
/** AC-7: planning judges the Epic, the output contract and the task file only: no diff, no proof file, no ledger, no ticks. */
export const PLANNING_RULES: Array<(ctx: Ctx) => void> = [rulesK2P, rulesI, rulesC, rulesB, rulesG, rulesX, rulesO];

export function lintOpened(o: Opened, complete: boolean, diff: DiffHash | null, planning = false): { violations: Violation[]; info: string[] } {
  const ctx: Ctx = { o, model: o.model as PacketModel, complete, planning, diff, v: [], info: [...(o.model?.info ?? [])], ledgerBroken: false, records: planning ? [] : loadLedger(o.dir).records };
  for (const rule of planning ? PLANNING_RULES : RULES) rule(ctx);
  const claims = o.packet.claims ?? [];
  if (claims.length) ctx.info.push(`info: packet ${o.packet.id} holds claims (${claims.map(c => c.id).join(', ')}); write each as a required proof item`);
  return { violations: ctx.v, info: ctx.info };
}

export interface LintOptions { root: string; packetId?: string; branch?: string; complete: boolean; planning?: boolean; sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv; /** `kg pr validate` judges the code, so it leaves the validation rules out of the lint it shows the validator. */ skipValidationRules?: boolean }

export function runLint(lo: LintOptions): Promise<LintRun> {
  return withGitCache(() => runLintRun(lo));
}

async function runLintRun(lo: LintOptions): Promise<LintRun> {
  let o: Opened;
  try { o = await openPacket({ root: lo.root, packetId: lo.packetId, branch: lo.branch, sessionId: lo.sessionId, userFile: lo.userFile, env: lo.env, parse: true, check: fullTemplateCheck }); }
  catch (e) {
    if (e instanceof OpenError) return { exitCode: e.exitCode, violations: e.exitCode === 4 && e.message === 'K2' ? [{ rule: 'K2', file: 'packet.json', reason: e.lines[0].replace(/^K2 packet\.json: /, '').split(' | fix: ')[0], fix: 'edit the files to the active templates, then set template to the output of kg change templates show --json' }] : [], info: e.notes, lines: e.lines, ...(e.lookup ? { lookup: e.lookup } : {}) };
    throw e;
  }
  let diff: DiffHash | null = null;
  const info: string[] = [...o.notes];
  let hashError = '';
  if (!lo.planning) {
    try { diff = packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet); }
    catch (e) { hashError = (e as Error).message.split('\n')[0]; }
  }
  if (hashError && !lo.complete) info.push(`info: no diff hash (${hashError}); X0 and E2 skipped`);
  const r = lintOpened(o, lo.complete, diff, !!lo.planning);
  if (lo.complete && diff) {
    // knowle-frcnol9 R-2: a head behind its target had its CI run on an older target; the line is information, the exit code is unchanged
    const behind = git(o.project.workDir, ['rev-list', '--count', `${diff.range.head}..${diff.range.targetRef}`]);
    const n = behind.status === 0 ? Number(behind.stdout.trim()) : 0;
    if (n > 0) r.info.push(`info: ${diff.range.targetRef} holds ${n} commit(s) the head does not hold, so a CI run of this head tested an older ${o.packet.target} | fix: rebase on ${diff.range.targetRef}, push, then capture the CI run again`);
  }
  if (hashError && lo.complete) r.violations.unshift({ rule: 'X0', file: 'change', reason: `cannot compute the diff hash: ${hashError}` });
  // Epic knowle-mpwa6d9 AC-6: an autonomy packet's complete lint reports V1 to V5, so a lint that passes is never followed by a gate that fails on them
  if (lo.complete && !lo.skipValidationRules && o.packet.review_mode === 'agent') {
    r.violations.push(...rulesV(o, diff, o.model?.bead?.contentSha256 ?? null), ...await rulesAgentReview(o, lo.sessionId));
  }
  return { exitCode: r.violations.length ? 1 : 0, violations: r.violations, info: [...info, ...r.info], lines: r.violations.map(formatViolation) };
}


/** T6: the template's own example text (all set files together) passes P2, I1 and I2. */
export function exampleProblems(set: TemplateSet): TemplateProblem[] {
  const files = set.set.files.map(n => parseFile(n, set.texts[n] ?? '', set.roles[n]));
  const v: Violation[] = [];
  set.set.files.forEach((n, i) => v.push(...checkStructure(files[i], set.roles[n])));
  v.push(...checkIds(files, set, () => true));
  return v.map(x => ({ rule: 'T6', file: x.file, reason: `example text fails ${x.rule}: ${x.item ? `${x.item} ` : ''}${x.reason}` }));
}

/** T10: each short text (set.json short_dir) passes the structure and id checks; placeholders are allowed (P3 forces the agent to fill them). */
export function shortTextProblems(set: TemplateSet): TemplateProblem[] {
  if (!set.shortTexts) return [];
  const files = set.set.files.map(n => parseFile(n, set.shortTexts?.[n] ?? '', set.roles[n]));
  const v: Violation[] = [];
  set.set.files.forEach((n, i) => v.push(...checkStructure(files[i], set.roles[n])));
  v.push(...checkIds(files, set, () => true));
  return v.map(x => ({ rule: 'T10', file: `${set.set.short_dir}/${x.file}`, reason: `short text fails ${x.rule}: ${x.item ? `${x.item} ` : ''}${x.reason}` }));
}

/** What `kg pr templates check` adds about the short texts: why they were dropped at load, then T10. Never a K1: a broken short text must not switch the gate off. */
export function shortCheckProblems(set: TemplateSet): TemplateProblem[] {
  return [...(set.shortProblems ?? []), ...shortTextProblems(set)];
}

/** checkTemplateSet, then T6 when nothing else fired, plus the skipped-rule info lines. */
export function fullTemplateCheck(set: TemplateSet, modes: Record<string, string[]>): { problems: TemplateProblem[]; info: string[] } {
  const base = checkTemplateSet(set, modes);
  const info = Object.entries(modes).flatMap(([m, files]) => skippedRules(set, m, files));
  if (base.problems.length) return { problems: base.problems, info };
  return { problems: exampleProblems(set), info };
}

export { sectionName };
