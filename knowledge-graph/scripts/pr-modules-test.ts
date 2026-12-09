#!/usr/bin/env npx tsx
/** Path -> architecture module mapping (spec 11.1) and the glob matcher. Temp folders only. */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { architectDocFolders, readModules, mapPaths, globMatch } from '../src/pr/modules.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

assert(globMatch('src/*.ts', 'src/a.ts') && !globMatch('src/*.ts', 'src/x/a.ts'), '* stays inside one folder');
assert(globMatch('lib/**', 'lib/a/b/c.dart') && globMatch('lib/**/x.dart', 'lib/x.dart'), '** crosses folders, **/ may be empty');
assert(globMatch('src/cli.ts', 'src/cli.ts') && !globMatch('src/cli.ts', 'src/cli.tsx'), 'exact paths');
assert(globMatch('hotfix/*', 'hotfix/login') && !globMatch('hotfix/*', 'feat/hotfix/x'), 'branch patterns use the same matcher');
assert(globMatch('origin/env/*', 'origin/env/prod') && !globMatch('origin/env/*', 'origin/main'), 'target patterns written <remote>/<target>');

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-modules-')));
try {
  const arch = join(tmp, 'docs', 'architect');
  mkdirSync(join(arch, 'M01-first-thing', 'decisions'), { recursive: true });
  mkdirSync(join(arch, 'M02-second'), { recursive: true });
  mkdirSync(join(arch, '_template'), { recursive: true });
  mkdirSync(join(tmp, 'docs', 'other'), { recursive: true });
  writeFileSync(join(arch, 'arch-kit.yaml'), 'title: x\n');
  writeFileSync(join(arch, 'M01-first-thing', 'module.yaml'), 'id: M01\nname: "First thing"\nc4_type: component\nowns:\n  - "src/a.ts"\n  - "lib/**"\ndiagrams: []\n');
  writeFileSync(join(arch, 'M02-second', 'module.yaml'), 'id: M02\nname: "Second"\nowns:\n  - "src/b/*.ts"\n  - "!src/b/skip.ts"\n');
  writeFileSync(join(arch, '_template', 'module.yaml'), 'id: M00\nname: "Module name"\nowns: []\n');

  const folders = architectDocFolders(tmp, []);
  assert(folders.join() === 'docs/architect', 'default: every docs/* folder with an arch-kit.yaml', folders.join(','));
  assert(architectDocFolders(tmp, ['docs/other']).join() === 'docs/other', 'configured folders win');

  const mods = readModules(tmp, folders);
  assert(mods.map(m => m.id).join() === 'M01,M02', 'M* folders only (the template is not a module)', mods.map(m => m.id).join());
  assert(mods[0].name === 'First thing' && mods[0].owns.join() === 'src/a.ts,lib/**', 'id, name and owns read from the block list');
  assert(mods[0].moduleYaml === 'docs/architect/M01-first-thing/module.yaml' && mods[0].contractYaml === 'docs/architect/M01-first-thing/contract.yaml' && mods[0].decisionsDir === 'docs/architect/M01-first-thing/decisions/', 'paths of module.yaml, contract.yaml and decisions/');

  const m = mapPaths(mods, ['src/a.ts', 'lib/x/y.dart', 'src/b/c.ts', 'src/b/skip.ts', 'README.md']);
  assert(m.modules.find(x => x.module.id === 'M01')?.paths.join() === 'src/a.ts,lib/x/y.dart', 'M01 gets its paths');
  assert(m.modules.find(x => x.module.id === 'M02')?.paths.join() === 'src/b/c.ts', 'M02 gets its glob path, not the excluded one');
  assert(m.unowned.join() === 'src/b/skip.ts,README.md', 'paths no module owns are listed', m.unowned.join());
  assert(mapPaths(readModules(tmp, []), ['x']).unowned.join() === 'x', 'no architecture docs: every path is unowned');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
