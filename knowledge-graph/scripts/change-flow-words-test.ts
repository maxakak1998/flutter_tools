#!/usr/bin/env npx tsx
/**
 * The words of the change flow (Epic knowle-nxvw46h, R-12, E-12).
 * The texts a reader sees say "change", "change flow" or "work packet", not "PR". This test is a fixed search:
 *   - scope: every string literal and template-literal part in src/**\/*.ts (read with the TypeScript compiler API:
 *     comments, identifiers and import/export specifiers are not read), plus the text files skills/**, rules/**,
 *     assets/**, scripts/setup-hooks.sh, docs/*.md, .claude/rules/*.md, .claude/skills/sync-docs/**, README.md, CLAUDE.md;
 *   - words: `kg pr`, `PR flow`, `PR-flow`, `PRs`, whole-word `PR` and `pull request`, any letter case;
 *   - the allow-list K1 to K5 of OUTPUT.md is removed first (case-sensitive); nothing else may match;
 *   - a K4 or K5 entry that matches nothing is stale and fails.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'fs';
import { join, relative } from 'path';
import ts from 'typescript';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');

/** The AC-2 words, any letter case. `\bpr\b` also covers `PR flow`, `PR-flow` and `kg pr`; `PRs` and `pull request` are added. */
const WORDS = /\bpr\b|\bprs\b|pull request/gi;

/** K1 to K3: strings allowed in any file (case-sensitive), as patterns. */
const ANY_FILE: RegExp[] = [
  // K1: BR-5 kept names
  /\bsrc\/pr\b[A-Za-z0-9_./-]*/g,
  /(?:\.knowledge-graph\/)?state\/pr(?:-abandoned)?\/?/g,
  /\bpr-abandoned\b/g,
  /["'`]pr["'`]/g,                       // the settings key as a quoted string
  /\bpr section\b/g,
  /\bpr\.[a-z_]+(?:\.[a-z_]+)*/g,        // pr.<key>
  /\bPR_BODY(?:\.roles\.json|\.md)?/g,
  /\bpr_body\b/g,
  /\bkg-pr-gate(?:\.sh|:)?/g,
  // K2: other paths, markers and program-read values
  /\bpr-templates\b/g,
  /\bpr-flow\.md\b/g,
  /\bkg-rule-marker-pr-flow\b/g,
  /\bkg-pr-flow:(?:begin|end)\b/g,
  /\.claude\/skills\/kg-pr-flow\b/g,
  /\bkg-pr-(?:packet|run|retire|verdict|feedback)\/1\b/g,
  /\bpr-(?:step-dropped|step|findings|finding)\b/g,
  /\bassets\/pr\b/g,
  /\bscripts\/(?:fixtures\/)?pr-[A-Za-z0-9*._-]*/g,
  /\b2026-12-09-ai-pr-flow-[a-z0-9-]*\.md\b/g,
  /- PR:/g,
  /<PR URL>/g,
  // K3: hosting site commands
  /\bgh pr(?: [a-z-]+)?/g,
  /\bglab mr [a-z-]+/g,
  /\/pulls\b/g,
  /\bmerge_request\b/g,
  /\*"pr "\*/g,
];

/** K2: the stems `pr-<name>` of the test and fixture names, only in these three files. */
const STEM_FILES = new Set(['docs/testing.md', 'docs/key-files.md', 'CLAUDE.md']);
const STEM = /\bpr-[a-z0-9-]+/g;

/** K4 and K5: one file, one exact string, a minimum count (a count of 0 is stale). `max` pins an upper count. */
interface Entry { id: string; file: string; text: string; min?: number; max?: number }
const ENTRIES: Entry[] = [
  { id: 'K4', file: 'src/cli.ts', text: 'kg pr is the old name of kg change', min: 1, max: 1 },
  { id: 'K5', file: 'src/pr/export.ts', text: 'PR/MR body' },
  { id: 'K5', file: 'src/pr/status.ts', text: 'MR/PR' },
  { id: 'K5', file: 'src/pr/lint.ts', text: 'PR body' },
  { id: 'K5', file: 'src/client.ts', text: 'commits/PRs' },
  { id: 'K5', file: 'CLAUDE.md', text: 'pull request' },
  { id: 'K5', file: 'docs/testing.md', text: 'pull request' },
  { id: 'K5', file: '.claude/skills/sync-docs/SKILL.md', text: 'commit message or PR' },
  // `kg pr gate --hook` is the call the generated hook makes (R-7): a guide may only quote it to describe what the hook runs.
  // The pin is an upper count: a new line that tells a reader to run the old call fails.
  { id: 'K5', file: 'scripts/setup-hooks.sh', text: 'kg pr gate --hook', max: 5 },
  { id: 'K5', file: 'docs/hooks-deep-dive.md', text: 'kg pr gate --hook', max: 1 },
  { id: 'K5', file: '.claude/rules/pr-flow.md', text: 'kg pr gate --hook', max: 1 },
];

/** Literals whose whole text is `pr`: allowed only in these files, at most this many (counts on main 1d42b1e). */
const BARE_PR_LITERALS: Record<string, number> = {
  'src/cli.ts': 2, 'src/pr/cli.ts': 2, 'src/pr/epic-goal.ts': 1, 'src/pr/packet-store.ts': 1, 'src/pr/steps.ts': 1,
  'src/pr/templates.ts': 1, 'src/pr/settings-write.ts': 1, 'src/pr/hook-commands.ts': 3,
};

export interface Unit { file: string; line: number; text: string }

/** Every reader-facing string of a TypeScript source: string literals and template parts, minus import/export specifiers. */
export function literalsOf(file: string, source: string): Unit[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const units: Unit[] = [];
  const visit = (node: ts.Node): void => {
    const isText = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node);
    if (isText) {
      const p = node.parent;
      const spec = p && (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p) || (ts.isCallExpression(p) && p.expression.kind === ts.SyntaxKind.ImportKeyword));
      if (!spec) units.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text: (node as ts.LiteralLikeNode).text });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return units;
}

/** The text of a unit with the allow-list removed, and the entry counts it consumed. */
function strip(file: string, text: string, counts: Map<Entry, number>): string {
  let t = text;
  for (const e of ENTRIES) {
    if (e.file !== file) continue;
    const n = t.split(e.text).length - 1;
    if (n > 0) { counts.set(e, (counts.get(e) ?? 0) + n); t = t.split(e.text).join(' '); }
  }
  for (const re of ANY_FILE) t = t.replace(re, ' ');
  if (STEM_FILES.has(file)) t = t.replace(STEM, ' ');
  return t;
}

export interface Hit { file: string; line: number; word: string; text: string }

/** The units of one file that still hold an AC-2 word after the allow-list; and the entry counts. */
export function scanUnits(file: string, units: Unit[], counts: Map<Entry, number>): Hit[] {
  const hits: Hit[] = [];
  for (const u of units) {
    // Epic: a src literal whose whole text is `pr` is the command token or the settings key (K1), counted per file below.
    if (u.text === 'pr' && file.endsWith('.ts')) continue;
    for (const ln of u.text.split('\n').map((t, i) => ({ t, i }))) {
      const rest = strip(file, ln.t, counts);
      for (const m of rest.matchAll(WORDS)) hits.push({ file, line: u.line + ln.i, word: m[0], text: ln.t.trim().slice(0, 140) });
    }
  }
  return hits;
}

/** Text files: one unit per line. */
export function linesOf(file: string, source: string): Unit[] {
  return source.split('\n').map((text, i) => ({ file, line: i + 1, text }));
}

function walk(dir: string, accept: (name: string) => boolean, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, accept, out);
    else if (accept(n)) out.push(p);
  }
  return out;
}

function staleEntries(counts: Map<Entry, number>, entries: Entry[]): string[] {
  const bad: string[] = [];
  for (const e of entries) {
    const n = counts.get(e) ?? 0;
    if (n < (e.min ?? 1)) bad.push(`${e.id} ${e.file}: "${e.text}" matches nothing (stale)`);
    if (e.max !== undefined && n > e.max) bad.push(`${e.id} ${e.file}: "${e.text}" appears ${n} times, at most ${e.max} allowed`);
  }
  return bad;
}

// ---- Part A: the scanner itself, on fixture lines (E-12) ----
console.error('\n📋 Part A: the scanner on fixture lines (E-12)');
{
  const run = (file: string, text: string, entries = ENTRIES): { hits: Hit[]; stale: string[] } => {
    const counts = new Map<Entry, number>();
    const hits = scanUnits(file, linesOf(file, text), counts);
    return { hits, stale: staleEntries(counts, entries.filter(e => e.file === file)) };
  };
  const a = run('docs/x.md', 'ok line\nrun kg pr lint now\n');
  assert(a.hits.length === 1 && a.hits[0].file === 'docs/x.md' && a.hits[0].line === 2, '"run kg pr lint" fails, naming the file and the line', JSON.stringify(a.hits));
  assert(run('docs/x.md', 'Hook PR gate').hits.length === 1, '"Hook PR gate" fails');
  assert(run('docs/x.md', 'the PR flow and the pull requests and PRs and PR-flow').hits.length >= 4, 'PR flow, pull request, PRs and PR-flow each fail');
  for (const ok of ['gh pr create --draft', 'edit PR_BODY.md', 'PR_BODY.roles.json', 'files in .knowledge-graph/state/pr/x', 'glab mr create', 'the pr section', 'set pr.remote', 'src/pr/cli.ts', 'kg-pr-gate: blocked', 'kg-pr-packet/1', 'pr-step tag', '- PR: <PR URL>', 'scripts/pr-gate-test.ts']) {
    const r = run('docs/x.md', ok);
    assert(r.hits.length === 0, `"${ok}" passes`, JSON.stringify(r.hits));
  }
  assert(run('docs/testing.md', 'a pull request runs pr-hook-test').hits.length === 0, 'K5 "pull request" and the pr-<name> stem pass in docs/testing.md');
  assert(run('docs/x.md', 'a pull request').hits.length === 1 && run('docs/x.md', 'see pr-hook-test').hits.length === 1, 'the same words fail in a file that is not on the K5/K2 list');
  const fake: Entry[] = [{ id: 'K5', file: 'docs/x.md', text: 'never written', min: 1 }];
  assert(run('docs/x.md', 'plain text', fake).stale.length === 1, 'a K5 entry that matches nothing fails as stale');
  const lits = literalsOf('src/x.ts', "import { a } from './pr/x.js';\nconst a = 'run kg pr lint';\n// kg pr in a comment\nconst PrThing = `t ${1} PR flow`;\nconst b = 'pr';\n");
  assert(lits.map(u => u.text).join('|') === 'run kg pr lint|t | PR flow|pr', 'literalsOf reads string and template parts, not comments, identifiers or import specifiers', JSON.stringify(lits));
}

// ---- Part B: the tree ----
console.error('\n📋 Part B: the tree (R-12)');
const rel = (p: string): string => relative(ROOT, p);
const hits: Hit[] = [];
const counts = new Map<Entry, number>();
const bare: Record<string, number> = {};
for (const p of walk(join(ROOT, 'src'), n => n.endsWith('.ts'))) {
  const file = rel(p);
  const units = literalsOf(file, readFileSync(p, 'utf-8'));
  const n = units.filter(u => u.text === 'pr').length;
  if (n) bare[file] = n;
  hits.push(...scanUnits(file, units, counts));
}
const textFiles = [
  ...walk(join(ROOT, 'skills'), () => true), ...walk(join(ROOT, 'rules'), () => true), ...walk(join(ROOT, 'assets'), () => true),
  join(ROOT, 'scripts', 'setup-hooks.sh'),
  ...walk(join(ROOT, 'docs'), n => n.endsWith('.md')).filter(p => !rel(p).slice('docs/'.length).includes('/')),
  ...walk(join(ROOT, '.claude', 'rules'), n => n.endsWith('.md')),
  ...walk(join(ROOT, '.claude', 'skills', 'sync-docs'), () => true),
  join(ROOT, 'README.md'), join(ROOT, 'CLAUDE.md'),
];
for (const p of textFiles) {
  const file = rel(p);
  hits.push(...scanUnits(file, linesOf(file, readFileSync(p, 'utf-8')), counts));
}
assert(textFiles.length > 20, 'the text files are found', String(textFiles.length));
for (const [file, n] of Object.entries(bare)) {
  const max = BARE_PR_LITERALS[file] ?? 0;
  assert(n <= max, `${file}: ${n} string literal(s) whose whole text is "pr" (at most ${max})`);
}
const stale = staleEntries(counts, ENTRIES);
assert(stale.length === 0, 'every K4/K5 entry matches, none beyond its pin', stale.join('; '));
const byFile = new Map<string, Hit[]>();
for (const h of hits) byFile.set(h.file, [...(byFile.get(h.file) ?? []), h]);
const shown = [...byFile.entries()].slice(0, 12).map(([f, hs]) => `${f}: ${hs.length} (first ${hs[0].line}: ${hs[0].text})`);
assert(hits.length === 0, `no AC-2 word is left outside the allow-list (${hits.length} lines in ${byFile.size} files)`, '\n     ' + shown.join('\n     '));

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
