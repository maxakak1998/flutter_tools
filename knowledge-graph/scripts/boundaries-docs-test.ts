#!/usr/bin/env npx tsx
/** Gate 2 docs (Epic knowle-kj87o8r, R-10): each doc names the graph setting, the graph form, depends_on, the baseline file and D1 to D7. */
import { readFileSync } from 'fs';
import { join } from 'path';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const root = join(import.meta.dirname, '..');
const docs = ['docs/cli.md', 'docs/architecture.md', '.claude/rules/module-awareness.md', 'docs/key-files.md', 'docs/testing.md'];
const needs: Array<[string, RegExp]> = [
  ['the graph setting modules.import_graph', /modules\.import_graph/],
  ['the graph form (version, include, sha256, imports)', /version/i],
  ['depends_on', /depends_on/],
  ['the baseline file', /boundaries-baseline\.json/],
  ['the rules D1 to D7', /D1 to D7/],
];
for (const d of docs) {
  const text = readFileSync(join(root, d), 'utf-8');
  for (const [what, re] of needs) assert(re.test(text), `${d} names ${what}`);
}
const arch = readFileSync(join(root, 'docs/architecture.md'), 'utf-8');
for (const w of ['include', 'sha256', 'imports', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', '--write-baseline', '--shrink-baseline']) assert(arch.includes(w), `docs/architecture.md explains ${w}`);
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
