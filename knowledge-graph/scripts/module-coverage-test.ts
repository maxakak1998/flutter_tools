#!/usr/bin/env npx tsx
/**
 * Architecture gate 1, coverage (Epic knowle-8py7a86): the O0, O2 and O3 lint faults, the `modules.coverage` switch, the
 * `check.ownership` reader and `kg change modules --check`. Scratch repositories from the PR fixture (a map in
 * docs/architect, a bead in the sync folder, a packet), in-process lint and the CLI from src. Only O lines are judged: the
 * other rules are the business of their own tests. Usage: npx tsx scripts/module-coverage-test.ts
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll, gitc } from './fixtures/pr-git.js';
import { formatViolation, runLint, type LintRun } from '../src/pr/lint.js';
import { assert, finish } from './fixtures/pr-lint-helpers.js';

const KIT = (ownership: string): string => `title: fixture\ncheck:\n${ownership}`;
const ONE_LINE = KIT('  ownership: {include: ["lib/**", "lib2/**", "shared/**"], exclude: ["lib2/gen/**"]}   # a comment\n');
const M01 = 'id: M01\nname: "Export"\nowns:\n  - "lib/**"\n';

interface S {
  /** `on` or another value written to modules.coverage in the shared file; null = key absent. */
  coverage?: string | null;
  where?: 'shared' | 'local';
  /** arch-kit.yaml of docs/architect; null = delete the whole map. */
  kit?: string | null;
  /** module.yaml texts by path under docs/ (written as given). */
  modules?: Record<string, string>;
  /** files written (text) or deleted (null) in the change. */
  files?: Record<string, string | null>;
  /** moves: old -> new */
  moves?: Record<string, string>;
  /** module tags of the bead; null = leave as the fixture has it (none). */
  bead?: string[];
  /** a base commit pushed to main before the change (path -> text), for the deleted-file case. */
  onMain?: Record<string, string>;
  env?: NodeJS.ProcessEnv;
}

function put(root: string, rel: string, text: string): void { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); }

async function build(s: S): Promise<GoodPacket> {
  const g = await makeGoodPacketCopy();
  const r = g.root;
  if (s.onMain) {
    gitc(r, 'checkout', '-q', 'main');
    for (const [p, t] of Object.entries(s.onMain)) put(r, p, t);
    commitAll(r, 'base files'); gitc(r, 'push', '-q', 'origin', 'main'); gitc(r, 'checkout', '-q', g.branch); gitc(r, 'rebase', '-q', 'main');
  }
  const file = join(r, '.knowledge-graph', s.where === 'local' ? 'settings.local.json' : 'settings.json');
  const cur = existsSync(file) ? JSON.parse(readFileSync(file, 'utf-8')) : {};
  if (s.coverage !== null && s.coverage !== undefined) cur.modules = { ...(cur.modules ?? {}), coverage: s.coverage };
  writeFileSync(file, JSON.stringify(cur, null, 2));
  if (s.kit === null) rmSync(join(r, 'docs'), { recursive: true, force: true });
  else put(r, 'docs/architect/arch-kit.yaml', s.kit ?? ONE_LINE);
  for (const [p, t] of Object.entries(s.modules ?? {})) put(r, `docs/${p}`, t);
  for (const [p, t] of Object.entries(s.files ?? {})) { if (t === null) rmSync(join(r, p)); else put(r, p, t); }
  for (const [from, to] of Object.entries(s.moves ?? {})) { mkdirSync(dirname(join(r, to)), { recursive: true }); gitc(r, 'mv', from, to); }
  if (s.bead) {
    const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
    const b = JSON.parse(readFileSync(f, 'utf-8')); b.tags = s.bead.map(m => `module:${m}`); writeFileSync(f, JSON.stringify(b));
  }
  commitAll(r, withRefs('change', g.beadRef));
  return g;
}

const lint = (g: GoodPacket, o: { complete?: boolean; planning?: boolean; env?: NodeJS.ProcessEnv } = {}): Promise<LintRun> =>
  runLint({ root: g.root, complete: !!o.complete, planning: o.planning, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: o.env ?? {} });
const faults = (r: LintRun): string[] => r.violations.filter(v => v.rule.startsWith('O')).map(formatViolation);
const infos = (r: LintRun): string[] => r.info.filter(l => /\bO[023]\b/.test(l));
const has = (lines: string[], ...parts: string[]): boolean => lines.some(l => parts.every(p => l.includes(p)));

async function scenario(name: string, s: S, check: (g: GoodPacket) => Promise<void>): Promise<void> {
  console.error(`\n📋 ${name}`);
  const g = await build(s);
  try { await check(g); } finally { g.cleanup(); }
}

const ON = { coverage: 'on' };
const UNOWNED = { 'lib2/a.dart': 'x\n' };

// ---------- the switch (R-1) ----------
await scenario('R-1: setting absent: the O rules say nothing, not even an info line', { files: UNOWNED }, async g => {
  const r = await lint(g, { complete: true });
  assert(faults(r).length === 0 && infos(r).length === 0, 'default is off', JSON.stringify([faults(r), infos(r)]));
});
await scenario('R-1: shared on', { ...ON, files: UNOWNED }, async g => {
  assert(has(faults(await lint(g)), 'O2 lib2/a.dart'), 'shared on gives O2');
});
await scenario('R-1: shared value that is not on reads as off', { coverage: 'yes', files: UNOWNED }, async g => {
  assert(faults(await lint(g)).length === 0, 'any other value is off');
});
await scenario('R-1: the local file is ignored with F2', { coverage: 'on', where: 'local', files: UNOWNED }, async g => {
  const r = await lint(g);
  assert(faults(r).length === 0, 'local on does not turn the rule on');
  assert(has(r.info, 'F2', 'modules.coverage'), 'F2 line names modules.coverage', r.info.join(' | '));
});
await scenario('R-1: KG_SETTINGS is ignored with F2', { files: UNOWNED }, async g => {
  const r = await lint(g, { env: { KG_SETTINGS: JSON.stringify({ modules: { coverage: 'on' } }) } });
  assert(faults(r).length === 0 && has(r.info, 'F2', 'modules.coverage'), 'env layer ignored with F2', r.info.join(' | '));
});

// ---------- the reader (R-2, E-7) ----------
const BLOCK = KIT('  ownership:   # who owns what\n    include:\n      # sources\n      - "lib/**"\n      - "lib2/**"   # more\n    exclude: ["lib2/gen/**"]\n');
const INLINE_BLOCK = KIT('  ownership:\n    include: ["lib/**", "lib2/**"]\n    exclude:\n      - "lib2/gen/**"\n');
for (const [label, kit] of [['one line with a trailing comment', ONE_LINE], ['block with items and comments', BLOCK], ['block with inline lists', INLINE_BLOCK]] as const) {
  await scenario(`R-2: reader, ${label}`, { ...ON, kit, files: { ...UNOWNED, 'lib2/gen/x.dart': 'g\n' } }, async g => {
    const f = faults(await lint(g));
    assert(has(f, 'O2 lib2/a.dart') && !has(f, 'lib2/gen/x.dart') && !has(f, 'O0'), 'include and exclude read', JSON.stringify(f));
  });
}
await scenario('R-2: a folder with no check.ownership judges nothing, with its info line', { ...ON, kit: 'title: fixture\n', files: UNOWNED }, async g => {
  const r = await lint(g);
  assert(has(infos(r), 'O2 skipped for docs/architect', 'check.ownership include'), 'info line names the folder', JSON.stringify(infos(r)));
  assert(has(faults(r), 'O0'), 'and nothing declares one: O0');
});
await scenario('R-2: an empty include judges nothing', { ...ON, kit: KIT('  ownership: {include: [], exclude: []}\n'), files: UNOWNED }, async g => {
  const r = await lint(g);
  assert(has(infos(r), 'O2 skipped for docs/architect') && !has(faults(r), 'O2'), 'info, no O2', JSON.stringify([infos(r), faults(r)]));
});

// ---------- O0 ----------
await scenario('O0: rule on, no folder declares check.ownership', { ...ON, kit: 'title: fixture\n' }, async g => {
  for (const complete of [false, true]) {
    const f = faults(await lint(g, { complete }));
    assert(f.length === 1 && f[0].startsWith('O0 change: modules.coverage is on but no arch-kit.yaml declares check.ownership | fix: add check: ownership:') && f[0].includes('or set modules.coverage off'), `O0 text (complete=${complete})`, JSON.stringify(f));
  }
  const p = await lint(g, { planning: true });
  assert(faults(p).length === 0 && has(infos(p), 'O0', 'check.ownership'), 'planning: O0 only as an info line', JSON.stringify([faults(p), infos(p)]));
});
await scenario('AC-2: rule on and no map folder at all: no fault, no line', { ...ON, kit: null, files: UNOWNED }, async g => {
  const r = await lint(g, { complete: true });
  assert(faults(r).length === 0 && infos(r).length === 0, 'a project with no map is never faulted', JSON.stringify([faults(r), infos(r)]));
});
await scenario('R-5: rule off and no map: the same lines as the old code', { files: UNOWNED, kit: null }, async g => {
  const r = await lint(g, { complete: true });
  assert(faults(r).length === 0 && infos(r).length === 0, 'no O line, no O info');
});

// ---------- O2 ----------
await scenario('O2: unowned file, plain and complete', { ...ON, files: UNOWNED }, async g => {
  for (const complete of [false, true]) {
    const f = faults(await lint(g, { complete })).filter(l => l.startsWith('O2'));
    assert(f.length === 1 && f[0] === 'O2 lib2/a.dart: no module of docs/architect owns it | fix: add "lib2/a.dart" to the owns list of one docs/architect/M<nn>-<name>/module.yaml, or a new module (architect-docs skill: archdocs new module), or add a pattern to check.ownership exclude when it needs no module', `O2 text (complete=${complete})`, JSON.stringify(f));
  }
  const p = await lint(g, { planning: true });
  assert(faults(p).length === 0, 'planning run has no diff: no O2');
});
await scenario('O2: two owners in one folder', { ...ON, files: UNOWNED, modules: { 'architect/M02-a/module.yaml': 'id: M02\nname: "A"\nowns:\n  - "lib2/**"\n', 'architect/M03-b/module.yaml': 'id: M03\nname: "B"\nowns:\n  - "lib2/a.dart"\n' } }, async g => {
  const f = faults(await lint(g));
  assert(f.length === 1 && f[0].startsWith('O2 lib2/a.dart: owned by M02 and M03 of docs/architect | fix: keep it in one owns list'), 'two owners', JSON.stringify(f));
});
await scenario('O2: owned once in each of two folders gives none', {
  ...ON, files: { 'shared/a.dart': 'x\n' },
  kit: KIT('  ownership: {include: ["shared/**"], exclude: []}\n'),
  modules: { 'architect/M07-s/module.yaml': 'id: M07\nname: "S"\nowns:\n  - "shared/**"\n', 'arch2/arch-kit.yaml': KIT('  ownership: {include: ["shared/**"], exclude: []}\n'), 'arch2/M07-s/module.yaml': 'id: M07\nname: "S2"\nowns:\n  - "shared/**"\n' },
}, async g => {
  const f = faults(await lint(g));
  assert(!has(f, 'O2'), 'no O2', JSON.stringify(f));
  const c = faults(await lint(g, { complete: true }));
  assert(c.filter(l => l.startsWith('O3')).length === 1 && c[0].includes('M07'), 'a repeated id counts once for O3 (E-2, BR-9)', JSON.stringify(c));
});
await scenario('E-1: a rename is judged at its new path only', { ...ON, moves: { 'lib/export.dart': 'lib2/renamed.dart' } }, async g => {
  const f = faults(await lint(g));
  assert(f.length === 1 && f[0].startsWith('O2 lib2/renamed.dart:'), 'new path only', JSON.stringify(f));
});
await scenario('O2: a deleted file is not judged', { ...ON, onMain: { 'lib2/gone.dart': 'x\n' }, files: { 'lib2/gone.dart': null } }, async g => {
  assert(!has(faults(await lint(g)), 'O2'), 'no O2 for a deleted unowned file');
});
await scenario('O2: outside include, under exclude and KG data paths are not judged; a docs/tests-only change touches no module (E-4)', {
  ...ON, kit: KIT('  ownership: {include: ["lib/**", "lib2/**", ".knowledge-graph/sync/**"], exclude: ["lib2/gen/**"]}\n'),
  files: { 'README.md': 'r\n', 'lib2/gen/x.dart': 'g\n', '.knowledge-graph/sync/chunks/zz.json': '{}\n' },
}, async g => {
  const r = await lint(g, { complete: true });
  assert(!has(faults(r), 'O2'), 'no O2', JSON.stringify(faults(r)));
});
await scenario('E-3: a ! pattern that removes a file from its only owner makes it O2', {
  ...ON, files: { 'lib/gen.dart': 'g\n' }, modules: { 'architect/M01-export/module.yaml': 'id: M01\nname: "Export"\nowns:\n  - "lib/**"\n  - "!lib/gen.dart"\n' },
}, async g => {
  assert(has(faults(await lint(g)), 'O2 lib/gen.dart'), 'O2 for lib/gen.dart');
});
await scenario('E-8: a module added together with its files: no O2 for them, O3 names the new id', {
  ...ON, bead: ['M01'], files: UNOWNED, modules: { 'architect/M02-new/module.yaml': 'id: M02\nname: "New"\nowns:\n  - "lib2/**"\n' },
}, async g => {
  const f = faults(await lint(g, { complete: true }));
  assert(!has(f, 'O2') && f.length === 1 && f[0].startsWith('O3 packet.json: the change touches M02, bead ') && f[0].includes('names M01'), 'O3 for M02 only', JSON.stringify(f));
});

// ---------- O3 ----------
await scenario('O3: the bead names no modules', { ...ON }, async g => {
  const c = faults(await lint(g, { complete: true }));
  assert(c.length === 1 && c[0] === `O3 packet.json: the change touches M01 and bead ${g.beadRef} names no modules | fix: issue_update {issue_ref: "${g.beadRef}", modules: ["M01"]}`, 'final lint: the naming fix', JSON.stringify(c));
  const p = await lint(g);
  assert(faults(p).length === 0 && has(infos(p), `O3 bead ${g.beadRef} names no modules`, 'kg change modules --paths'), 'plain lint: info only', JSON.stringify([faults(p), infos(p)]));
  const pl = await lint(g, { planning: true });
  assert(faults(pl).length === 0, 'planning: no O3 fault');
});
await scenario('O3: the bead names another module', { ...ON, bead: ['M05'] }, async g => {
  const c = faults(await lint(g, { complete: true }));
  assert(c.length === 1 && c[0].startsWith(`O3 packet.json: the change touches M01, bead ${g.beadRef} names M05 | fix: issue_update {issue_ref: "${g.beadRef}", modules: ["M05","M01"]`) && c[0].includes('modules_reason') && c[0].endsWith('"}') && !c[0].includes('kg change bead refresh'), 'widening fix with modules_reason, ending at the issue_update call', JSON.stringify(c));
  assert(!has(infos(await lint(g)), 'O3'), 'plain lint: no info once the bead names modules');
});
await scenario('O3: the bead names the module: nothing', { ...ON, bead: ['M01'] }, async g => {
  assert(faults(await lint(g, { complete: true })).length === 0, 'covered');
});
await scenario('E-5: a bead the sync folder cannot read: no O3, no second fault', { ...ON }, async g => {
  const f = join(g.dir, 'packet.json'); const p = JSON.parse(readFileSync(f, 'utf-8')); p.bead.ref = 'upcozm-gone000'; writeFileSync(f, JSON.stringify(p, null, 2));
  const r = await lint(g, { complete: true });
  assert(!has(faults(r), 'O3') && r.violations.some(v => v.rule === 'B1'), 'B1 only', JSON.stringify(r.violations.map(v => v.rule)));
});

// ---------- check mode (R-6, E-6) ----------
function check(g: GoodPacket, ...args: string[]): { status: number | null; out: string; errOut: string } { return g.kg(['change', 'modules', '--check', ...args]); }
await scenario('R-6: check mode', { files: { 'lib/new.dart': 'x\n' } }, async g => {
  const ok = check(g);
  assert(ok.status === 0 && /^ok: \d+ changed source files, each owned by one module/m.test(ok.out), 'every file owned: exit 0 and the ok line, with the setting off', JSON.stringify(ok));
  put(g.root, 'lib2/b.dart', 'x\n'); commitAll(g.root, withRefs('more', g.beadRef));
  const bad = check(g);
  assert(bad.status === 1 && /^O2 lib2\/b\.dart: no module of docs\/architect owns it/m.test(bad.out), 'an unowned file: exit 1 with the O2 line', JSON.stringify(bad));
  const base = check(g, '--base', 'HEAD');
  assert(base.status === 0 && /^ok: 0 changed source files/m.test(base.out), '--base HEAD: nothing changed, exit 0', JSON.stringify(base));
  const bogus = check(g, '--base', 'no-such-ref');
  assert(bogus.status === 2, 'an unknown base: exit 2', JSON.stringify(bogus));
  assert(check(g, '--paths', 'x').status === 2, '--check with --paths: exit 2');
  rmSync(g.dir, { recursive: true, force: true });
  const noPacket = check(g);
  assert(noPacket.status === 1 && /O2 lib2\/b\.dart/.test(noPacket.out), 'no packet: the base comes from pr.target_branch', JSON.stringify(noPacket));
  const sf = join(g.root, '.knowledge-graph', 'settings.json'); const s = JSON.parse(readFileSync(sf, 'utf-8')); s.pr.target_branch = 'nope'; writeFileSync(sf, JSON.stringify(s));
  assert(check(g).status === 2, 'an unknown target branch: exit 2');
});
await scenario('R-6: check mode in a project with no map', { kit: null, files: { 'lib/new.dart': 'x\n' } }, async g => {
  const r = check(g);
  assert(r.status === 1 && r.out.includes('O0 change: no arch-kit.yaml declares check.ownership, so check mode has nothing to judge | fix:'), 'exit 1 with the check-mode O0 text', JSON.stringify(r));
});

finish();
