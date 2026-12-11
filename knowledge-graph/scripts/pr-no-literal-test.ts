#!/usr/bin/env npx tsx
/** PR5: no template heading, prefix, header, word, none-text or file name inside a string or regex of src/pr (spec 6.5). */
import { existsSync, readdirSync, readFileSync, statSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'fs';
import { join, relative } from 'path';
import { tmpdir } from 'os';
import ts from 'typescript';
import { loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;

function collectTokens(s: TemplateSet): string[] {
  const t = new Set<string>();
  const heading = (h: string) => {
    const bare = h.replace(/^#+\s*/, '');
    if (/\{(n|title)\}/.test(h)) { for (const frag of bare.split(/\{[^}]+\}/)) { const f = frag.trim(); if (/[A-Za-z]/.test(f)) t.add(f.replace(/:$/, '').trim()); } return; }
    t.add(h); t.add(bare);
  };
  for (const r of Object.values(s.roles)) {
    for (const sec of r.sections ?? []) {
      heading(sec.heading);
      if (sec.none_text) t.add(sec.none_text);
      for (const p of sec.parts ?? []) if (p.line_prefix) t.add(p.line_prefix);
      if (sec.table) { for (const c of sec.table.columns) t.add(c.header); for (const w of Object.values(sec.table.status_words ?? {})) t.add(w); }
    }
    const o = r.output;
    if (o) {
      for (const h of [o.verdict?.heading, o.requirement_table?.heading, o.issues?.heading, o.missing_evidence?.heading, o.summary?.heading]) if (h) heading(h);
      if (o.verdict) { t.add(o.verdict.line_prefix); for (const w of Object.values(o.verdict.words)) t.add(w); }
      if (o.requirement_table) { for (const c of o.requirement_table.columns) t.add(c.header); for (const w of Object.values(o.requirement_table.result_words)) t.add(w); }
      for (const sv of o.issues?.severities ?? []) t.add(sv.word);
      for (const f of o.issues?.fields ?? []) t.add(f.line_prefix);
      for (const nt of [o.issues?.none_text, o.missing_evidence?.none_text]) if (nt) t.add(nt);
    }
  }
  for (const f of [...s.set.files, ...Object.values(s.set.step_prompts), s.set.validation_file, s.set.bead, ...(s.set.pr_body ? [s.set.pr_body] : [])]) t.add(f);
  return [...t].filter(x => x.trim().length > 0);
}

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function finder(tokens: string[]): (text: string) => string | null {
  const res = tokens.map(tok => ({ tok, re: new RegExp(`(?<![A-Za-z0-9_])${esc(tok)}(?![A-Za-z0-9_])`) }));
  return (text) => res.find(r => r.re.test(text))?.tok ?? null;
}

/** Every string-literal-like node of a TS file: [line, text]. */
function literals(path: string): Array<[number, string]> {
  const src = ts.createSourceFile(path, readFileSync(path, 'utf-8'), ts.ScriptTarget.ES2022, true);
  const found: Array<[number, string]> = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || n.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      const text = n.kind === ts.SyntaxKind.RegularExpressionLiteral ? n.getText(src) : (n as ts.LiteralLikeNode).text;
      found.push([src.getLineAndCharacterOfPosition(n.getStart(src)).line + 1, text]);
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return found;
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });
}

const tokens = collectTokens(set);
const find = finder(tokens);
assert(tokens.includes('# Out of scope') && tokens.includes('Out of scope') && tokens.includes('NOT_PROVEN') && tokens.includes('EVIDENCE') && tokens.includes('Phase') && tokens.includes('None.'), 'tokens collected from the shipped set', tokens.join(' | '));

// self-check: a planted literal is found
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-nolit-')));
try {
  writeFileSync(join(tmp, 'x.ts'), "export const a = 'see EVIDENCE.md';\nexport const b = /NOT_PROVEN/;\nexport const c = 'evidence_table';\n");
  const hits = literals(join(tmp, 'x.ts')).filter(([, t]) => find(t));
  assert(hits.length === 2, 'the scanner finds a planted file name and a planted word in a regex, and not a canonical key', JSON.stringify(hits));
} finally { rmSync(tmp, { recursive: true, force: true }); }

const violations: string[] = [];
for (const f of walk(join(REPO, 'src', 'pr'))) {
  for (const [line, text] of literals(f)) { const tok = find(text); if (tok) violations.push(`${relative(REPO, f)}:${line}: "${tok}" in ${JSON.stringify(text.slice(0, 60))}`); }
}
const skill = join(REPO, 'skills', 'kg-work', 'SKILL.md');
assert(existsSync(skill), 'the kg-work skill ships (U6), so it is always scanned');
if (existsSync(skill)) {
  readFileSync(skill, 'utf-8').split('\n').forEach((l, i) => { const tok = find(l); if (tok) violations.push(`skills/kg-work/SKILL.md:${i + 1}: "${tok}"`); });
}
assert(violations.length === 0, 'no template literal in src/pr (and the skill)', `\n    ${violations.join('\n    ')}`);

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
