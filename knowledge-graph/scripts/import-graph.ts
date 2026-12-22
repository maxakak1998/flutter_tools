#!/usr/bin/env npx tsx
/**
 * The import graph of this repository, in the form `modules.import_graph` reads (docs/architecture.md): version 1,
 * `include`, and per file its SHA-256 and the project-relative files it imports. The KG parses no language; this
 * script does, with TypeScript's own `preProcessFile` (imports, `import type`, re-exports and `import()`).
 * Relative specifiers only; `.js` maps to `.ts`; a folder maps to its `index.ts`; a package import is left out.
 * Usage: npx tsx scripts/import-graph.ts [--root <folder>]   (writes .knowledge-graph/cache/import-graph.json)
 */
import { createHash } from 'crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { dirname, join, posix } from 'path';
import ts from 'typescript';

export const INCLUDE = ['src/**/*.ts'];
export const OUT = '.knowledge-graph/cache/import-graph.json';

function walk(root: string, rel: string, acc: string[]): string[] {
  for (const name of readdirSync(join(root, rel)).sort()) {
    const p = `${rel}/${name}`;
    if (statSync(join(root, p)).isDirectory()) walk(root, p, acc);
    else if (name.endsWith('.ts')) acc.push(p);
  }
  return acc;
}

/** The project file a relative specifier of `from` names, or null (package import, or nothing there). */
function resolveSpecifier(root: string, from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = posix.normalize(posix.join(posix.dirname(from), spec));
  const isFile = (p: string): boolean => existsSync(join(root, p)) && statSync(join(root, p)).isFile();
  const tries = [base.replace(/\.js$/, '.ts'), base, `${base}.ts`, `${base}/index.ts`];
  return tries.find(isFile) ?? null;
}

export function buildGraph(root: string): { version: 1; include: string[]; files: Record<string, { sha256: string; imports: string[] }> } {
  const files: Record<string, { sha256: string; imports: string[] }> = {};
  const src = existsSync(join(root, 'src')) ? walk(root, 'src', []) : [];
  for (const f of src.sort()) {
    const bytes = readFileSync(join(root, f));
    const info = ts.preProcessFile(bytes.toString('utf-8'), true, true);
    const imports = new Set<string>();
    for (const i of info.importedFiles) { const r = resolveSpecifier(root, f, i.fileName); if (r) imports.add(r); }
    files[f] = { sha256: createHash('sha256').update(bytes).digest('hex'), imports: [...imports].sort() };
  }
  return { version: 1, include: INCLUDE, files };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--root');
  const root = i > 0 ? process.argv[i + 1] : process.cwd();
  const out = join(root, OUT);
  mkdirSync(dirname(out), { recursive: true });
  const g = buildGraph(root);
  writeFileSync(out, JSON.stringify(g, null, 1) + '\n');
  console.error(`import graph: ${Object.keys(g.files).length} files -> ${OUT}`);
}
