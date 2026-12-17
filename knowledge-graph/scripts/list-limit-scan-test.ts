#!/usr/bin/env npx tsx
/**
 * Scan test for listChunks limits (packet dogfood6b, rows E-2). A fixed limit of 1000 or more silently cuts a read that
 * means "every item" once the graph grows past it (the 10,000 caps this packet removed). Every `listChunks(` call in
 * src/**\/*.ts must pass ALL_ITEMS, a number literal below 1000, or be on the allowed list below with its reason.
 * Part F runs the scan on fixture text, part S on the real source. No build, no daemon.
 * Usage: npx tsx scripts/list-limit-scan-test.ts
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, dirname, relative } from 'path';
import { fileURLToPath } from 'url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

interface Allowed { file: string; limit: string; reason: string }
interface CommentOnly { file: string; limit: string }

/** Reads that keep a named or large limit on purpose; each needs `// kept limit: <reason>` on its line or the line above. */
const ALLOWED: Allowed[] = [
  { file: 'src/daemon.ts', limit: '1000', reason: 'the refuted-operational sweep looks at the first 1000 only' },
  { file: 'src/tools/life-draft-skill.ts', limit: '1000', reason: 'a skill draft reads the first 1000 learnings of the domain' },
  { file: 'src/tools/list.ts', limit: 'limit', reason: 'the caller of knowledge_list chooses the limit' },
  { file: 'src/tools/state-checkpoint.ts', limit: 'limit', reason: 'the caller chooses how many decisions a checkpoint holds' },
];
/** Reads below 1000 that also keep a reason comment (a small limit is part of what the read means). */
const COMMENT_ONLY: CommentOnly[] = [
  { file: 'src/dashboard/api.ts', limit: '500' },
  { file: 'src/tools/store.ts', limit: '1' },
  { file: 'src/tools/evolve.ts', limit: '1' },
];

interface Call { file: string; line: number; limit: string | null }

/** Text from the open paren at `open` to its matching close paren, split at top-level commas. */
function splitArgs(text: string, open: number): string[] {
  const parts: string[] = [];
  let depth = 0; let cur = ''; let quote = '';
  for (let i = open + 1; i < text.length; i++) {
    const ch = text[i];
    if (quote) { cur += ch; if (ch === '\\') { cur += text[++i] ?? ''; } else if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; cur += ch; continue; }
    if (ch === '(' || ch === '{' || ch === '[') depth++;
    if (ch === ')' || ch === '}' || ch === ']') {
      if (depth === 0) { parts.push(cur.trim()); return parts; }
      depth--;
    }
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  parts.push(cur.trim());
  return parts;
}

function callsOf(file: string, text: string): Call[] {
  const out: Call[] = [];
  const lines = text.split('\n');
  for (const m of text.matchAll(/\blistChunks\(/g)) {
    const idx = m.index ?? 0;
    const line = text.slice(0, idx).split('\n').length;
    const trimmed = lines[line - 1].trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue; // a mention in a comment
    if (/async\s+$/.test(text.slice(Math.max(0, idx - 8), idx))) continue; // a method definition
    const args = splitArgs(text, idx + m[0].length - 1);
    if (/^filters\s*:/.test(args[0] ?? '')) continue; // the IStorage declaration
    out.push({ file, line, limit: args.length > 1 && args[1] !== '' ? args[1] : null });
  }
  return out;
}

const hasReason = (text: string, line: number): boolean => {
  const lines = text.split('\n');
  return /\/\/ kept limit:/.test(lines[line - 1] ?? '') || /\/\/ kept limit:/.test(lines[line - 2] ?? '');
};

export function scan(files: Array<{ file: string; text: string }>, allowed: Allowed[], commentOnly: CommentOnly[]): string[] {
  const failures: string[] = [];
  const used = new Set<Allowed | CommentOnly>();
  for (const f of files) {
    for (const c of callsOf(f.file, f.text)) {
      const lim = c.limit;
      const row = allowed.find(a => a.file === c.file && a.limit === lim);
      const small = commentOnly.find(a => a.file === c.file && a.limit === lim);
      if (row) used.add(row);
      if (small) used.add(small);
      if ((row || small) && !hasReason(f.text, c.line)) failures.push(`${c.file}:${c.line}: kept listChunks limit has no reason comment`);
      if (lim === 'ALL_ITEMS' || row) continue;
      if (lim !== null && /^\d[\d_]*$/.test(lim) && Number(lim.replace(/_/g, '')) < 1000) continue;
      failures.push(`${c.file}:${c.line}: listChunks limit ${lim ?? 'none'} is not the every-item value, a number below 1000, or an allowed read | fix: use ALL_ITEMS when every item is meant, else add the read to the allowed list with its reason`);
    }
  }
  for (const a of allowed) if (!used.has(a)) failures.push(`allowed read ${a.file} ${a.limit} not found`);
  for (const a of commentOnly) if (!used.has(a)) failures.push(`allowed read ${a.file} ${a.limit} not found`);
  return failures;
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (name.endsWith('.ts') && !name.endsWith('-test.ts')) out.push(p);
  }
  return out;
}

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

console.error('\n📋 Part F: the scan on fixture text');
const one = (text: string, allowed: Allowed[] = [], commentOnly: CommentOnly[] = []): string[] => scan([{ file: 'src/fixture.ts', text }], allowed, commentOnly);
assert(one('listChunks({}, 10000)').length === 1, 'a fixed 10000 fails');
assert(one('listChunks({}, 10_000)').length === 1, 'a fixed 10_000 fails');
assert(one('const MAX = 20;\nlistChunks({}, MAX)').length === 1, 'a named limit not on the list fails');
const none = one('listChunks({ category: \'issue\' })');
assert(none.length === 1 && none[0].includes('limit none') && none[0].startsWith('src/fixture.ts:1:'), 'a call with no limit fails with "none" and its line', none.join('|'));
assert(one('listChunks({}, 999)').length === 0, 'a number below 1000 passes');
assert(one('listChunks({}, ALL_ITEMS)').length === 0, 'ALL_ITEMS passes');
assert(one('listChunks({}, 20)').length === 0, 'a small number with no comment passes');
assert(one('listChunks({ a: [1, 2] }, ALL_ITEMS)').length === 0, 'commas inside the filter object do not move the limit');
assert(one('async listChunks(filters: ListFilters, limit = 50) {}\nlistChunks(filters: ListFilters, limit?: number): Promise<X>;').length === 0, 'method definitions and the declaration are skipped');
assert(one('// listChunks({}, 5000) in a comment').length === 0, 'a mention in a comment is skipped');
const stale = one('listChunks({}, ALL_ITEMS)', [{ file: 'src/fixture.ts', limit: '1000', reason: 'r' }]);
assert(stale.length === 1 && stale[0] === 'allowed read src/fixture.ts 1000 not found', 'an allowed row with no matching call fails', stale.join('|'));
assert(one('// kept limit: first 1000 only\nlistChunks({}, 1000)', [{ file: 'src/fixture.ts', limit: '1000', reason: 'r' }]).length === 0, 'an allowed read with its comment above passes');
assert(one('listChunks({}, 1000) // kept limit: first 1000 only', [{ file: 'src/fixture.ts', limit: '1000', reason: 'r' }]).length === 0, 'an allowed read with its comment on the line passes');
const nocomment = one('listChunks({}, 1000)', [{ file: 'src/fixture.ts', limit: '1000', reason: 'r' }]);
assert(nocomment.length === 1 && nocomment[0] === 'src/fixture.ts:1: kept listChunks limit has no reason comment', 'an allowed read without its comment fails', nocomment.join('|'));
const smallNo = one('listChunks({}, 500)', [], [{ file: 'src/fixture.ts', limit: '500' }]);
assert(smallNo.length === 1 && smallNo[0].includes('no reason comment'), 'a commentOnly read without its comment fails', smallNo.join('|'));
assert(one('// kept limit: dashboard page\nlistChunks({}, 500)', [], [{ file: 'src/fixture.ts', limit: '500' }]).length === 0, 'a commentOnly read with its comment passes');
assert(one('listChunks({}, 20)', [], [{ file: 'src/fixture.ts', limit: '500' }]).includes('allowed read src/fixture.ts 500 not found'), 'a stale commentOnly row fails');

console.error('\n📋 Part S: the real source');
const files = sourceFiles(join(REPO, 'src')).map(p => ({ file: relative(REPO, p), text: readFileSync(p, 'utf-8') }));
const real = scan(files, ALLOWED, COMMENT_ONLY);
for (const f of real) console.error(`    ${f}`);
assert(real.length === 0, `every listChunks read in src/ passes (${files.length} files)`, `${real.length} failure(s)`);

console.error(`\n${failed ? '❌' : '✅'} list-limit-scan-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
