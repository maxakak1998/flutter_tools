#!/usr/bin/env npx tsx
/**
 * The docs of packet backend-fixes name what the code now does (R-16, EV-12):
 *   docs/testing.md   the stop line of the load helper (`kill <pid>`) and the two new tests, no stop by a kill by name;
 *   docs/storage.md   the SurrealDB 3.0.1 syntax the backend relies on;
 *   docs/key-files.md rows for the four new files.
 * Run: npx tsx scripts/backend-fixes-docs-test.ts
 */
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const doc = (name: string) => readFileSync(join(ROOT, 'docs', name), 'utf8');

let passed = 0;
let failed = 0;
function check(ok: boolean, name: string, detail?: string): void {
  if (ok) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const testing = doc('testing.md');
const storage = doc('storage.md');
const keyFiles = doc('key-files.md');

console.error('docs/testing.md');
check(testing.includes('suite-load-run: pid <pid>; stop it with: kill <pid>'), 'the helper stop line with `kill <pid>`');
check(testing.includes('scripts/surreal-storage-test.ts'), 'names scripts/surreal-storage-test.ts');
check(testing.includes('scripts/suite-load-run-test.ts'), 'names scripts/suite-load-run-test.ts');
check(!/row checks skip there/.test(testing), 'the actor-state surreal row no longer mentions a skip');

console.error('docs/storage.md');
check(storage.includes('type::record'), 'type::record');
check(/NONE/.test(storage), 'NONE for an absent optional field');
check(storage.includes("RELATE (type::record('chunk', $fromId)) -> <table> -> (type::record('chunk', $toId))"), 'bracketed RELATE records');
check(storage.includes('<|k,COSINE|>'), '<|k,COSINE|>');
check(storage.includes('@surrealdb/node` 3.2.0') && storage.includes('@surrealdb/node-native'), 'the engine versions and why');
check(!storage.includes('type::thing('), 'no doc line still shows a type::thing call');

console.error('package.json and package-lock.json (R-19)');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version?: string }> };
check(pkg.dependencies['@surrealdb/node'] === '^3.2.0', '@surrealdb/node ^3.2.0', pkg.dependencies['@surrealdb/node']);
check(pkg.dependencies['surrealdb'] === '^2.2.2', 'surrealdb ^2.2.2', pkg.dependencies['surrealdb']);
check(pkg.dependencies['@surrealdb/node-native'] === '^4.1.1', '@surrealdb/node-native ^4.1.1', pkg.dependencies['@surrealdb/node-native']);
check(/^3\.2\./.test(lock.packages['node_modules/@surrealdb/node']?.version ?? ''), 'the lock pins @surrealdb/node 3.2.x', lock.packages['node_modules/@surrealdb/node']?.version);
check(/^2\.2\./.test(lock.packages['node_modules/surrealdb']?.version ?? ''), 'the lock pins surrealdb 2.2.x', lock.packages['node_modules/surrealdb']?.version);
for (const plat of ['linux-x64-gnu', 'darwin-arm64']) {
  check(!!lock.packages[`node_modules/@surrealdb/node-native-${plat}`], `the lock lists @surrealdb/node-native-${plat}`);
}

console.error('docs/key-files.md');
for (const f of ['scripts/surreal-storage-test.ts', 'scripts/suite-load-run-test.ts', 'scripts/fixtures/suite-load-wait.ts', 'scripts/backend-fixes-docs-test.ts']) {
  check(keyFiles.includes(f), `a row names ${f}`);
}

// The two words are built from parts, so this file does not match its own scan.
const killWords = new RegExp(`\\b(${'pk' + 'ill'}|${'kill' + 'all'})\\b`);
const offenders = ['testing.md', 'key-files.md'].flatMap((n) => doc(n).split('\n')
  .filter((l) => l.includes('suite-load-run') && killWords.test(l)).map((l) => `${n}: ${l.slice(0, 80)}`));
check(offenders.length === 0, 'no doc tells anyone to stop the load helper with a kill by name', offenders.join('; '));

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
