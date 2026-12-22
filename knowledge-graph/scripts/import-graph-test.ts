#!/usr/bin/env npx tsx
/** The import graph producer of this repository (scripts/import-graph.ts) on a fixture tree (Epic knowle-kj87o8r, R-9). */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { createHash } from 'crypto';
import { spawnSync } from 'child_process';
import { buildGraph } from './import-graph.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-import-graph-')));
const put = (rel: string, text: string): void => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
try {
  put('src/a.ts', [
    "import { x } from './b.js';", "import type { T } from './types.js';", "export * from './re.js';", "export { y } from './lib/index.js';",
    "import fs from 'fs';", "import ts from 'typescript';", "const m = await import('./dyn.js');", "import data from './data.json';",
  ].join('\n'));
  put('src/b.ts', 'export const x = 1;\n');
  put('src/types.ts', 'export type T = 1;\n');
  put('src/re.ts', 'export const r = 1;\n');
  put('src/dyn.ts', 'export const d = 1;\n');
  put('src/data.json', '{}');
  put('src/lib/index.ts', "import { x } from '../b.js';\nexport const y = x;\n");
  put('src/lone.ts', 'export {};\n');
  put('src/skip.d.ts', 'export {};\n');
  put('notes/other.ts', "import './x.js';\n");

  const g = buildGraph(root);
  assert(g.version === 1 && g.include.join() === 'src/**/*.ts', 'version 1 and include src/**/*.ts');
  assert(Object.keys(g.files).join() === 'src/a.ts,src/b.ts,src/dyn.ts,src/lib/index.ts,src/lone.ts,src/re.ts,src/skip.d.ts,src/types.ts', 'every .ts file under src (declaration files too: the include glob matches them) is listed, sorted; nothing outside src', Object.keys(g.files).join());
  assert(g.files['src/a.ts'].imports.join() === 'src/b.ts,src/data.json,src/dyn.ts,src/lib/index.ts,src/re.ts,src/types.ts', 'static, type, re-export, dynamic and folder-index imports resolve; a package import is left out; .js maps to .ts', g.files['src/a.ts'].imports.join());
  assert(g.files['src/lib/index.ts'].imports.join() === 'src/b.ts', 'a parent-relative import resolves from the importing folder');
  assert(g.files['src/lone.ts'].imports.length === 0, 'a file with no imports has an empty list');
  assert(g.files['src/b.ts'].sha256 === createHash('sha256').update(readFileSync(join(root, 'src/b.ts'))).digest('hex'), 'sha256 is of the bytes');

  const r = spawnSync('npx', ['tsx', join(import.meta.dirname, 'import-graph.ts'), '--root', root], { encoding: 'utf-8' });
  const out = join(root, '.knowledge-graph/cache/import-graph.json');
  assert(r.status === 0 && JSON.parse(readFileSync(out, 'utf-8')).version === 1, 'the command writes .knowledge-graph/cache/import-graph.json', `${r.status} ${r.stderr}`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
