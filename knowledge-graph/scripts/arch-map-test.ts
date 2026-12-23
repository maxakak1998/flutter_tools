#!/usr/bin/env npx tsx
/**
 * This repository's own module map is true (Epic knowle-8py7a86, R-9): every src/**\/*.ts file kept in git has exactly one
 * owner in docs/architect, and the board module exists. The gate itself (`kg change modules --check`) judges a change's
 * files; this test judges the whole tree, so a file added in an earlier change cannot hide. Usage: npx tsx scripts/arch-map-test.ts
 */
import { spawnSync } from 'child_process';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { readModules, mapPaths } from '../src/pr/modules.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ls = spawnSync('git', ['-C', root, 'ls-files', '--', 'src/*.ts'], { encoding: 'utf-8' });
const files = ls.stdout.split('\n').filter(Boolean).filter(f => f.endsWith('.ts'));
assert(ls.status === 0 && files.length > 100, 'git lists the source files', `${ls.status} ${files.length}`);
const mods = readModules(root, ['docs/architect']);
const r = mapPaths(mods, files);
assert(r.unowned.length === 0, 'every source file has an owner', r.unowned.join(', '));
const twice = files.filter(f => mods.filter(m => mapPaths([m], [f]).modules.length > 0).length > 1);
assert(twice.length === 0, 'no source file has two owners', twice.join(', '));
const board = mods.find(m => m.id === 'M11');
assert(!!board && board.name === 'Board' && ['cli', 'reader', 'server'].every(n => board.owns.includes(`src/board/${n}.ts`)), 'M11 Board owns the three board files');
// Epic knowle-fgunzd8 R-8: the master flow names every module in some node (the checker's SYS M1 rule)
const flow = JSON.parse(readFileSync(join(root, 'docs/architect/_system/diagrams/flow/01-master-flow/diagram.spec.json'), 'utf-8')) as { nodes: { module?: string | string[] }[] };
const inFlow = new Set(flow.nodes.flatMap(n => (n.module === undefined ? [] : Array.isArray(n.module) ? n.module : [n.module])));
const absent = mods.map(m => m.id).filter(id => !inFlow.has(id));
assert(absent.length === 0, 'every module id appears in a master-flow node', absent.join(', '));
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
