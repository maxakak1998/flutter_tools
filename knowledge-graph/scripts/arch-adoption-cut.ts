#!/usr/bin/env npx tsx
/**
 * This repository's adoption cut for the boundaries check (Epic knowle-kj87o8r, R-11): an import between two modules whose
 * contracts already exchange a message (either direction: an `outputs` `to` or an `inputs` `from`) is a relation the docs
 * show, so it is declared in depends_on; every other import direction is a D1 line of the baseline.
 *   npx tsx scripts/arch-adoption-cut.ts            print the cut
 *   npx tsx scripts/arch-adoption-cut.ts --apply    append the depends_on import lines to the contract.yaml files
 *   npx tsx scripts/arch-adoption-cut.ts --verify   fail when a depends_on import line names a pair outside the message
 *                                                   set, or a D1 baseline line names a pair inside it
 * A later bead that reviews the baseline lines may change the --verify rule when it declares pairs without a message.
 */
import { appendFileSync, existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { readDependsOn, readGraph, moduleEdges, baselinePathOf } from '../src/pr/boundaries.js';
import { architectDocFolders, readModules } from '../src/pr/modules.js';

const root = process.cwd();
const GRAPH = '.knowledge-graph/cache/import-graph.json';
const folders = architectDocFolders(root, []);
const g = readGraph(root, { path: GRAPH });
if (!g.graph) { console.error(g.faults.map(f => f.reason).join('\n')); process.exit(2); }
const perFolder = folders.map(folder => ({ folder, modules: readModules(root, [folder]) })).filter(f => f.modules.length > 0);
const { edges } = moduleEdges(perFolder, g.graph);

/** Module pairs "A|B" (sorted ids) whose contracts exchange a message. */
function messagePairs(modules: Array<{ id: string; contractYaml: string }>): Set<string> {
  const pairs = new Set<string>();
  const add = (a: string, b: string): void => { pairs.add([a, b].sort().join('|')); };
  for (const m of modules) {
    const p = join(root, m.contractYaml);
    if (!existsSync(p)) continue;
    let section = '';
    for (const l of readFileSync(p, 'utf-8').split('\n')) {
      const top = /^(\w+):/.exec(l);
      if (top) section = top[1];
      const to = /^\s+to:\s*"?(M\d+)"?/.exec(l);
      const from = /^\s+from:\s*"?(M\d+)"?/.exec(l);
      if (section === 'outputs' && to) add(m.id, to[1]);
      if (section === 'inputs' && from) add(m.id, from[1]);
    }
  }
  return pairs;
}

const verify = process.argv.includes('--verify');
const apply = process.argv.includes('--apply');
let bad = 0;
for (const { folder, modules } of perFolder) {
  const messages = messagePairs(modules);
  const inMessages = (a: string, b: string): boolean => messages.has([a, b].sort().join('|'));
  const declared = [...(edges.get(folder) ?? new Map()).keys()].map(k => k.split('|')).filter(([a, b]) => inMessages(a, b));
  const baseline = [...(edges.get(folder) ?? new Map()).keys()].map(k => k.split('|')).filter(([a, b]) => !inMessages(a, b));
  if (!verify) {
    console.log(`${folder}: ${messages.size} module pairs exchange a message; ${declared.length} import directions to declare, ${baseline.length} to baseline`);
    for (const [a, b] of declared) console.log(`  declare  ${a} -> ${b}`);
    for (const [a, b] of baseline) console.log(`  baseline ${a} -> ${b}`);
  }
  if (apply) {
    for (const m of modules) {
      const mine = declared.filter(([a]) => a === m.id);
      if (!mine.length) continue;
      const p = join(root, m.contractYaml);
      const text = readFileSync(p, 'utf-8');
      appendFileSync(p, `${text.endsWith('\n') ? '' : '\n'}depends_on:\n${mine.map(([, b]) => `  - {to: ${b}, transport: import}`).join('\n')}\n`);
    }
  }
  if (verify) {
    const ids = new Set(modules.map(m => m.id));
    for (const m of modules) {
      const p = join(root, m.contractYaml);
      for (const d of existsSync(p) ? readDependsOn(readFileSync(p, 'utf-8'), m.contractYaml, m.id, ids).items : []) {
        if (d.transport === 'import' && !inMessages(m.id, d.to)) { console.error(`FAIL ${m.contractYaml}:${d.line}: depends_on import ${m.id} -> ${d.to}, but their contracts exchange no message`); bad++; }
      }
    }
    const bp = join(root, baselinePathOf(folder));
    for (const l of existsSync(bp) ? (JSON.parse(readFileSync(bp, 'utf-8')).accepted as Array<{ rule: string; from: string; to: string }>) : []) {
      if (l.rule === 'D1' && inMessages(l.from, l.to)) { console.error(`FAIL ${baselinePathOf(folder)}: D1 ${l.from} -> ${l.to}, but their contracts exchange a message: declare it`); bad++; }
    }
    console.log(`${folder}: ${messages.size} message pairs: ${[...messages].sort().join(' ')}`);
  }
}
if (verify) console.log(bad === 0 ? 'arch-adoption-cut: ok' : `arch-adoption-cut: ${bad} problems`);
process.exit(bad > 0 ? 1 : 0);
