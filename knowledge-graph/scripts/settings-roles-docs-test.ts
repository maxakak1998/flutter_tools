#!/usr/bin/env npx tsx
/**
 * The checker settings are named by role (Epic knowle-8n6fcpe, R-8): outside the one table of old names, no doc, rule, skill or
 * source file names an old key; the kg-work skill names `code_validator.model`; docs/cli.md names F5; this repository's own
 * settings file holds the three blocks; KG_FORMAT is 24. `docs/superpowers/` records what was built then and is left out.
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { KG_FORMAT } from '../src/version.js';
import { CHECKER_ROLES, OLD_NAMES } from '../src/pr/config.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ROOT = new URL('..', import.meta.url).pathname;
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf-8');
const walk = (dir: string, ext: RegExp): string[] => {
  const out: string[] = [];
  if (!existsSync(join(ROOT, dir))) return out;
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(rel, ext)); else if (ext.test(e.name)) out.push(rel);
  }
  return out;
};

// every old key of the table, as written without its `pr.` prefix, and the three section names it moves out of
const OLD = [...Object.keys(OLD_NAMES).map(k => k.replace(/^pr\./, '')), 'require_validation'];
const OLD_RE = new RegExp(`(?<![A-Za-z_])(${OLD.map(k => k.replace(/\./g, '\\.')).join('|')})(?![A-Za-z_])`);
/** The one old-name table of the rule file: its section is the only place a doc may name an old key. */
const OLD_TABLE_HEADING = '## Old names';

function offenders(files: string[]): string[] {
  const bad: string[] = [];
  for (const f of files) {
    if (f === 'src/pr/config.ts') continue; // holds OLD_NAMES
    let inTable = false;
    read(f).split('\n').forEach((line, i) => {
      if (f === '.claude/rules/pr-flow.md') {
        if (line.startsWith('## ')) inTable = line.startsWith(OLD_TABLE_HEADING);
        if (inTable) return;
      }
      if (OLD_RE.test(line)) bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 90)}`);
    });
  }
  return bad;
}

const docs = readdirSync(join(ROOT, 'docs')).filter(f => f.endsWith('.md')).map(f => join('docs', f));
const files = [...docs, '.claude/rules/pr-flow.md', ...walk('skills', /\.md$/), ...walk('src', /\.ts$/)];
const bad = offenders(files);
assert(bad.length === 0, 'no old checker key outside the OLD_NAMES table and the rule file\'s old-name table', bad.slice(0, 6).join(' | '));
const rule = read('.claude/rules/pr-flow.md');
assert(rule.includes(OLD_TABLE_HEADING) && Object.keys(OLD_NAMES).every(k => rule.includes(k.replace(/^pr\./, ''))), 'the rule file holds one old-name table naming all seven old keys');
assert(CHECKER_ROLES.every(r => rule.includes(`pr.${r}`) && read('docs/cli.md').includes(r)), 'the rule file and docs/cli.md name the three role keys');
for (const skill of ['skills/kg-work/SKILL.md', '.claude/skills/kg-work/SKILL.md']) {
  const t = read(skill);
  assert(t.includes('code_validator.model') && !/V4, `--runner` picks another/.test(t), `${skill}: the autonomy paragraph names code_validator.model, not --runner`);
}
assert(/\bF5\b/.test(read('docs/cli.md')), 'docs/cli.md names F5');
assert(read('docs/testing.md').includes('settings-roles-docs'), 'docs/testing.md lists this test');
const own = JSON.parse(read('.knowledge-graph/settings.json')).pr as Record<string, any>;
assert(own.steps === undefined && own.reviewer === undefined && own.validator === undefined && own.gate?.require_validation === undefined && own.runners?.claude?.model === undefined, 'this repository\'s settings file holds no old name');
assert(CHECKER_ROLES.every(r => own[r]?.runner === 'claude' && typeof own[r]?.model === 'string' && typeof own[r]?.timeout_seconds === 'number') && own.code_validator?.required === false, 'this repository\'s settings file holds the three blocks');
assert(KG_FORMAT >= 26, 'KG_FORMAT is 26 or later (the role names shipped in 26; a later change raises it again)', String(KG_FORMAT));

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
