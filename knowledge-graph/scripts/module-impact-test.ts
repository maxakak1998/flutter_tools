#!/usr/bin/env npx tsx
/**
 * Architecture gate 3, the impact statement (bead knowle-qmv1pu3): the touched modules of a diff, the packet record
 * modules.md, `kg change modules --diff --write`, the lint faults J1 to J6, and the switch `modules.impact`.
 * Temporary git repositories only, no daemon. The fixture project has M01 Export (owns lib/**); every case adds M02 Tools
 * (owns src/**) on main and rebases the branch over it.
 */
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'fs';
import { join } from 'path';
import { makeGoodPacketCopy, makePrProject, writeBead, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { shippedTemplatesDir } from '../src/pr/templates.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { spawnSync } from 'child_process';
import { TSX, CLI } from './fixtures/pr-fixture.js';
import { runValidate } from '../src/pr/validate.js';
import { runLint, type LintRun, type Violation } from '../src/pr/lint.js';
import { runGate } from '../src/pr/gate.js';
import { editJson } from './fixtures/pr-lint-helpers.js';
import { touchedModules, parseImpact, uncommittedMapEdits } from '../src/pr/module-impact.js';
import { readModules, architectDocFolders } from '../src/pr/modules.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const MODULES_MD = (g: GoodPacket): string => join(g.dir, 'modules.md');
const settingsFile = (g: GoodPacket): string => join(g.root, '.knowledge-graph', 'settings.json');
const userFile = (g: GoodPacket): string => join(g.home, '.knowledge-graph', 'knowledge.json');

function setShared(g: GoodPacket, value: string | null): void {
  const s = JSON.parse(readFileSync(settingsFile(g), 'utf-8'));
  if (value === null) delete s.modules; else s.modules = { ...(s.modules ?? {}), impact: value };
  writeFileSync(settingsFile(g), JSON.stringify(s, null, 2));
}

/** A fixture packet with M02 on main, the branch rebased over it and the switch on. */
async function prep(on = true): Promise<GoodPacket> {
  const g = await makeGoodPacketCopy();
  gitc(g.root, 'checkout', '-q', 'main');
  mkdirSync(join(g.root, 'docs', 'architect', 'M02-tools'), { recursive: true });
  mkdirSync(join(g.root, 'src'), { recursive: true });
  writeFileSync(join(g.root, 'docs', 'architect', 'M02-tools', 'module.yaml'), 'id: M02\nname: "Tools"\nowns:\n  - "src/**"\n');
  writeFileSync(join(g.root, 'src', 'tool.ts'), 'export const tool = 1;\n');
  commitAll(g.root, 'second module');
  gitc(g.root, 'push', '-q', 'origin', 'main');
  gitc(g.root, 'checkout', '-q', g.branch);
  gitc(g.root, 'rebase', '-q', 'main');
  if (on) setShared(g, 'on');
  return g;
}

const lintOf = (g: GoodPacket, complete = true, env: NodeJS.ProcessEnv = {}): Promise<LintRun> =>
  runLint({ root: g.root, complete, sessionId: '', userFile: userFile(g), env });
const jOf = (r: LintRun): Violation[] => r.violations.filter(v => /^J\d$/.test(v.rule));
const jIds = (r: LintRun): string => jOf(r).map(v => `${v.rule}${v.item ? ` ${v.item}` : ''}`).join(',');
const write = (g: GoodPacket) => g.kg(['change', 'modules', '--diff', '--write']);
const rows = (g: GoodPacket): string => readFileSync(MODULES_MD(g), 'utf-8').split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| Module') && !l.startsWith('| ---')).join('\n');
const commitSrc = (g: GoodPacket, text = 'export const tool = 2;\n'): void => { writeFileSync(join(g.root, 'src', 'tool.ts'), text); commitAll(g.root, 'edit tool'); };
const table = (...r: string[]): string => `# Module impact\n\nOne row per module the change touches.\n\n| Module | Verdict | Reason |\n| --- | --- | --- |\n${r.join('\n')}\n`;

// R-1: the touched modules of a diff (work folder map, deleted paths included, unowned paths ignored)
{
  const g = await prep();
  try {
    const mods = readModules(g.root, architectDocFolders(g.root, []));
    const t = touchedModules(mods, ['lib/export.dart', 'src/tool.ts', 'README.md']);
    assert(t.map(x => x.module.id).join() === 'M01,M02', 'R-1: touched modules in map order, the unowned README.md adds none', t.map(x => x.module.id).join());
    assert(touchedModules(mods, ['README.md']).length === 0, 'R-1: an unowned path touches no module');
    const both = readModules(g.root, ['docs/architect']);
    both[1].owns.push('lib/**');
    assert(touchedModules(both, ['lib/export.dart']).map(x => x.module.id).join() === 'M01,M02', 'R-1: a path owned by two modules touches both');
    assert(t[0].docsDir === 'docs/architect/M01-export' && !t[0].docsTouched, 'R-1: the docs folder is the folder of module.yaml, untouched here');
    const t2 = touchedModules(mods, ['lib/export.dart', 'docs/architect/M01-export/module.yaml']);
    assert(t2[0].docsTouched, 'E-3: module.yaml itself makes changed hold');
    const t3 = touchedModules(mods, ['lib/export.dart', 'docs/architect/M01-export-extra/x.md']);
    assert(!t3[0].docsTouched, 'a sibling folder with the same prefix is not the docs folder');
  } finally { g.cleanup(); }
}

// R-2: the write command
{
  const g = await prep();
  try {
    const r = write(g);
    assert(r.status === 0 && r.out.includes('modules.md: 1 modules, 1 without a verdict'), 'R-2: first write names the counts', `${r.status} ${r.out} ${r.errOut}`);
    assert(existsSync(MODULES_MD(g)) && rows(g) === '| M01 Export | ? | |', 'R-2: one ? row for M01', existsSync(MODULES_MD(g)) ? rows(g) : 'no file');
    const text = readFileSync(MODULES_MD(g), 'utf-8');
    assert(text.startsWith('# Module impact\n\nOne row per module the change touches. Verdict: changed (this change edits the module\'s docs folder) or unchanged (write why the docs still hold).\n\n| Module | Verdict | Reason |\n| --- | --- | --- |\n'), 'R-2: title, sentence and table header', text);
    writeFileSync(MODULES_MD(g), table('| M01 Export | unchanged | the export rules still hold |') + '\nnotes by hand\n');
    commitSrc(g);
    const r2 = write(g);
    assert(r2.status === 0 && rows(g) === '| M01 Export | unchanged | the export rules still hold |\n| M02 Tools | ? | |', 'R-2: the verdict is kept, a ? row is added for the new module', rows(g));
    assert(r2.out.includes('modules.md: 2 modules, 1 without a verdict') && !readFileSync(MODULES_MD(g), 'utf-8').includes('notes by hand'), 'R-2: counts line; notes outside the table are dropped (E-7)');
    writeFileSync(MODULES_MD(g), table('| M01 Export | unchanged | ok |', '| M02 Tools | changed | docs |', '| M07 Gone | unchanged | was here |'));
    const r3 = write(g);
    assert(r3.out.includes('dropped M07 Gone: the change no longer touches it') && rows(g).includes('M01 Export') && !rows(g).includes('M07'), 'R-2: a stale row is dropped with its line', r3.out);
    const r4 = g.kg(['change', 'modules', '--write']);
    assert(r4.status === 2, 'R-2: --write without --diff exits 2', `${r4.status} ${r4.errOut}`);
    assert(!existsSync(join(g.dir, 'packet.json')) || JSON.parse(readFileSync(join(g.dir, 'packet.json'), 'utf-8')).template.roles_hash !== undefined, 'R-2: modules.md is not a template role (packet.json keeps its roles hash)');
  } finally { g.cleanup(); }
}

// E-4: a rename across two modules, through a real diff, touches both (the old and the new path count)
{
  const g = await prep();
  try {
    gitc(g.root, 'mv', 'lib/export.dart', 'src/export.dart');
    commitAll(g.root, 'move the file across modules');
    const r = write(g);
    assert(r.status === 0 && rows(g) === '| M01 Export | ? | |\n| M02 Tools | ? | |', 'E-4: a rename between two modules gives a row to each', `${r.out} ${existsSync(MODULES_MD(g)) ? rows(g) : ''}`);
    const l = await lintOf(g);
    assert(!l.violations.some(v => v.rule === 'K2') && l.exitCode !== undefined, 'R-2: a packet that holds modules.md still opens (no K2)', l.lines.join('; '));
    // E-5: a new module added by the change is touched and changed holds
    mkdirSync(join(g.root, 'docs', 'architect', 'M03-new'), { recursive: true });
    writeFileSync(join(g.root, 'docs', 'architect', 'M03-new', 'module.yaml'), 'id: M03\nname: "New"\nowns:\n  - "fresh/**"\n');
    mkdirSync(join(g.root, 'fresh'), { recursive: true });
    writeFileSync(join(g.root, 'fresh', 'a.txt'), 'a\n');
    commitAll(g.root, 'a new module with its code');
    write(g);
    const t = touchedModules(readModules(g.root, ['docs/architect']), ['fresh/a.txt', 'docs/architect/M03-new/module.yaml']);
    assert(t.length === 1 && t[0].module.id === 'M03' && t[0].docsTouched && rows(g).includes('| M03 New | ? | |'), 'E-5: a new module added by the change is touched and changed holds', rows(g));
  } finally { g.cleanup(); }
}

// R-5: asking nothing
{
  const off = await prep(false);
  try {
    const r = write(off);
    assert(r.status === 0 && r.out.includes('module verdicts are off (modules.impact)') && !existsSync(MODULES_MD(off)), 'R-5: switch off, the write command prints its line and writes nothing', r.out);
    assert(jOf(await lintOf(off)).length === 0, 'R-5: switch off, the lint holds no J line');
  } finally { off.cleanup(); }
  const none = await prep();
  try {
    rmSync(join(none.root, 'docs'), { recursive: true });
    commitAll(none.root, 'no docs');
    const r = write(none);
    assert(r.status === 0 && r.out.includes('no module map') && !existsSync(MODULES_MD(none)), 'R-5: no map folder, one line, nothing written', r.out);
    assert(jOf(await lintOf(none)).length === 0, 'R-5: no map folder, no J line');
  } finally { none.cleanup(); }
  const missing = await prep();
  try {
    const s = JSON.parse(readFileSync(settingsFile(missing), 'utf-8'));
    s.pr.grounding = { ...(s.pr.grounding ?? {}), architect_docs: ['docs/nothere'] };
    writeFileSync(settingsFile(missing), JSON.stringify(s, null, 2));
    const r = write(missing);
    assert(r.status === 0 && r.out.includes('no module map') && jOf(await lintOf(missing)).length === 0, 'E-8: a configured folder that does not exist asks nothing', r.out);
  } finally { missing.cleanup(); }
  const unowned = await prep();
  try {
    gitc(unowned.root, 'reset', '-q', '--hard', 'main');
    setShared(unowned, 'on'); // the reset restored the tracked settings file
    writeFileSync(join(unowned.root, 'README.md'), 'changed\n');
    commitAll(unowned.root, 'readme');
    const r = write(unowned);
    assert(r.status === 0 && r.out.includes('modules.md: 0 modules') && !existsSync(MODULES_MD(unowned)), 'R-5: a diff touching no module writes nothing', r.out);
    assert(jOf(await lintOf(unowned)).length === 0, 'R-5: a diff touching no module and no record gives no J line');
    writeFileSync(MODULES_MD(unowned), table('| M01 Export | unchanged | old |', '| M09 Nowhere | changed | old |'));
    const l = await lintOf(unowned);
    assert(jIds(l) === 'J4 M01,J4 M09', 'R-5: leftover rows with no touched module give J4 each', jIds(l));
  } finally { unowned.cleanup(); }
}

// R-4: the lint faults
{
  const g = await prep();
  try {
    let r = await lintOf(g);
    const j1 = jOf(r);
    assert(jIds(r) === 'J1 M01' && j1[0].file === 'modules.md' && j1[0].reason === 'M01 Export is touched by the change (lib/export.dart) and has no verdict'
      && j1[0].fix === 'kg change modules --diff --write, then write changed or unchanged with a reason in its row', 'J1: no modules.md, one J1 per touched module with its line and fix', JSON.stringify(j1));
    writeFileSync(MODULES_MD(g), table('| M01 Export | ? | |'));
    assert(jIds(await lintOf(g)) === 'J1 M01', 'J1: the verdict ? is no verdict');
    writeFileSync(MODULES_MD(g), table('| M01 Export | changed | docs |'));
    r = await lintOf(g);
    assert(jIds(r) === 'J2 M01' && jOf(r)[0].reason === 'marked changed, but the change holds no file of docs/architect/M01-export', 'J2: changed with no file of the docs folder in the diff', JSON.stringify(jOf(r)));
    writeFileSync(MODULES_MD(g), table('| M01 Export | unchanged | |'));
    r = await lintOf(g);
    assert(jIds(r) === 'J3 M01' && (jOf(r)[0].fix ?? '').startsWith('write why the module'), 'J3: unchanged with no reason', JSON.stringify(jOf(r)));
    writeFileSync(MODULES_MD(g), table('| M01 Export | unchanged | the rules still hold |'));
    r = await lintOf(g);
    assert(jOf(r).length === 0, 'a correct record gives no J line', JSON.stringify(jOf(r)));
    // the plain lint: the same lines as info, exit by the other rules
    writeFileSync(MODULES_MD(g), table('| M01 Export | unchanged | |'));
    const plain = await lintOf(g, false);
    assert(jOf(plain).length === 0 && plain.info.some(l => l.startsWith('info: J3 modules.md M01: ') && l.endsWith('; a fault from --complete')), 'R-4: the plain lint prints the fault as an info line', plain.info.join('\n'));
    const planning = await runLint({ root: g.root, complete: false, planning: true, sessionId: '', userFile: userFile(g), env: {} });
    assert(jOf(planning).length === 0 && !planning.info.some(l => / J\d /.test(l)), 'R-4: --planning prints none');
    // J4: untouched and unknown ids
    writeFileSync(MODULES_MD(g), table('| M01 Export | unchanged | ok |', '| M02 Tools | unchanged | ok |', '| M09 Nowhere | unchanged | ok |'));
    r = await lintOf(g);
    assert(jIds(r) === 'J4 M02,J4 M09', 'J4: an untouched module and an unknown id', jIds(r));
    assert(jOf(r)[0].reason === 'the change does not touch M02' && jOf(r)[1].reason === 'names M09, which the module map does not hold', 'J4: the two reasons', JSON.stringify(jOf(r)));
    // J5
    writeFileSync(MODULES_MD(g), table('| M01 Export | unchanged |'));
    r = await lintOf(g);
    assert(jIds(r) === 'J5' && jOf(r)[0].line === 7 && jOf(r)[0].fix === 'write the row as | <id> <name> | changed or unchanged | <reason> |', 'J5: two cells', JSON.stringify(jOf(r)));
    writeFileSync(MODULES_MD(g), table('| M01 Export | unchanged | a | b |'));
    assert(jIds(await lintOf(g)) === 'J5', 'E-6: a reason holding a | has four cells and gets J5');
    writeFileSync(MODULES_MD(g), table('| M01 Export | maybe | x |'));
    r = await lintOf(g);
    assert(jIds(r) === 'J5' && jOf(r)[0].reason.includes('maybe'), 'J5: an unknown verdict word', JSON.stringify(jOf(r)));
    writeFileSync(MODULES_MD(g), table('| M01 Export | unchanged | one |', '| M01 Export | changed | two |'));
    r = await lintOf(g);
    assert(jIds(r) === 'J5' && jOf(r)[0].reason === 'two rows for M01', 'J5: two rows for one module (BR-14)', JSON.stringify(jOf(r)));
    // the gate fails on J1
    rmSync(MODULES_MD(g));
    const gate = await runGate({ root: g.root, sessionId: '', userFile: userFile(g), env: {} });
    assert(gate.exitCode !== 0 && gate.lines.some(l => l.startsWith('J1 modules.md M01')), 'R-4: the gate fails on J1', gate.lines.join('\n'));
    // an urgent packet gets the same lines
    editJson(g, 'packet.json', p => { p.urgent = { text: 'urgent', at: '2026-12-22T00:00:00Z' }; });
    assert(jIds(await lintOf(g)) === 'J1 M01', 'BR-12: an urgent packet gets the same J1');
  } finally { g.cleanup(); }
}

// R-3: an uncommitted map edit
{
  const cases: Array<{ name: string; make: (g: GoodPacket) => void; path: string }> = [
    { name: 'a modified file', make: g => writeFileSync(join(g.root, 'docs/architect/M01-export/contract.yaml'), 'module: M01\nedited: 1\n'), path: 'docs/architect/M01-export/contract.yaml' },
    { name: 'a deleted file', make: g => rmSync(join(g.root, 'docs/architect/M01-export/contract.yaml')), path: 'docs/architect/M01-export/contract.yaml' },
    { name: 'an untracked file', make: g => writeFileSync(join(g.root, 'docs/architect/M01-export/new.md'), 'x\n'), path: 'docs/architect/M01-export/new.md' },
    { name: 'a new uncommitted module folder', make: g => { mkdirSync(join(g.root, 'docs/architect/M03-new'), { recursive: true }); writeFileSync(join(g.root, 'docs/architect/M03-new/module.yaml'), 'id: M03\nname: "New"\nowns:\n  - "x/**"\n'); }, path: 'docs/architect/M03-new/module.yaml' },
    { name: 'a deleted arch-kit.yaml', make: g => rmSync(join(g.root, 'docs/architect/arch-kit.yaml')), path: 'docs/architect/arch-kit.yaml' },
    { name: 'a staged deletion of arch-kit.yaml (git rm)', make: g => gitc(g.root, 'rm', '-q', 'docs/architect/arch-kit.yaml'), path: 'docs/architect/arch-kit.yaml' },
  ];
  for (const c of cases) {
    const g = await prep();
    try {
      write(g); // a first record
      const before = existsSync(MODULES_MD(g)) ? readFileSync(MODULES_MD(g), 'utf-8') : '';
      c.make(g);
      const r = write(g);
      const after = existsSync(MODULES_MD(g)) ? readFileSync(MODULES_MD(g), 'utf-8') : '';
      assert(r.status === 1 && r.out.includes(`the module map has an uncommitted edit: ${c.path} | fix: commit it, then kg change modules --diff --write`) && after === before, `R-3: ${c.name}: the write command names the file, exits 1, leaves modules.md as it was`, `${r.status} ${r.out} ${r.errOut}`);
      const l = await lintOf(g);
      assert(jOf(l).some(v => v.rule === 'J6' && v.file === c.path && v.reason === 'the module map has an uncommitted edit' && v.fix === 'commit it, then kg change modules --diff --write'), `R-3: ${c.name}: the complete lint reports J6`, JSON.stringify(jOf(l)));
      assert(uncommittedMapEdits(g.root, []).includes(c.path), `${c.name}: uncommittedMapEdits names it`);
    } finally { g.cleanup(); }
  }
  const g = await prep();
  try { assert(uncommittedMapEdits(g.root, []).length === 0, 'a committed map has no uncommitted edit'); } finally { g.cleanup(); }
}

// R-9: a linked worktree whose map differs from the main checkout's
{
  const g = await prep();
  try {
    const wt = join(g.repo.tmp, 'wt');
    gitc(g.root, 'checkout', '-q', 'main');
    gitc(g.root, 'worktree', 'add', '-q', '-b', 'feat/other', wt, 'main');
    mkdirSync(join(wt, 'docs', 'architect', 'M01-export'), { recursive: true });
    writeFileSync(join(wt, 'docs', 'architect', 'M01-export', 'module.yaml'), 'id: M01\nname: "Export"\nowns:\n  - "lib/**"\n  - "src/tool.ts"\n');
    writeFileSync(join(wt, 'src-new.txt'), 'x\n');
    commitAll(wt, 'map of the worktree');
    const mods = readModules(wt, architectDocFolders(wt, []));
    assert(touchedModules(mods, ['src/tool.ts']).map(x => x.module.id).join() === 'M01,M02', 'R-9: the worktree map gives src/tool.ts to M01 too');
    const main = readModules(g.root, architectDocFolders(g.root, []));
    assert(touchedModules(main, ['src/tool.ts']).map(x => x.module.id).join() === 'M02', 'R-9: the main checkout map does not');
    gitc(g.root, 'worktree', 'remove', '--force', wt);
  } finally { g.cleanup(); }
}

// R-9 end to end: the write command, the lint and the validator question run in a linked worktree whose map differs from the main checkout's
{
  const g = await prep(false);
  try {
    // the branch's own commit: M02 also owns extra/**, a file of that folder changes; the switch is on in the main checkout's shared file only
    writeFileSync(join(g.root, 'docs', 'architect', 'M02-tools', 'module.yaml'), 'id: M02\nname: "Tools"\nowns:\n  - "src/**"\n  - "extra/**"\n');
    mkdirSync(join(g.root, 'extra'), { recursive: true });
    writeFileSync(join(g.root, 'extra', 'x.txt'), 'x\n');
    commitAll(g.root, 'extra owned by M02 in the branch map');
    gitc(g.root, 'checkout', '-q', 'main');
    setShared(g, 'on');
    const wt = join(g.repo.tmp, 'wt');
    gitc(g.root, 'worktree', 'add', '-q', wt, g.branch);
    const r = spawnSync(TSX, [CLI, 'change', 'modules', '--diff', '--write'], { cwd: wt, env: g.env, encoding: 'utf-8' });
    assert(r.status === 0 && readFileSync(MODULES_MD(g), 'utf-8').includes('| M02 Tools | ? | |'), 'R-9: the write command in a linked worktree gives extra/x.txt to M02 by the worktree map', `${r.status} ${r.stdout} ${r.stderr}`);
    const l = await runLint({ root: wt, complete: true, sessionId: '', userFile: userFile(g), env: {} });
    assert(jIds(l).includes('J1 M02'), 'R-9: the complete lint in a linked worktree reports M02 as touched', jIds(l));
    const file = join(g.repo.tmp, 'prompt-wt.md');
    await runValidate({ root: wt, printPrompt: file, sessionId: '', userFile: userFile(g), env: {} });
    const prompt = readFileSync(file, 'utf-8');
    assert(prompt.includes('| M02 Tools | ? | |; card: M02 Tools'), 'R-9: the validator question in a linked worktree holds the row and the card of M02', prompt.slice(prompt.indexOf('module verdicts') - 20, prompt.indexOf('module verdicts') + 600));
    gitc(g.root, 'worktree', 'remove', '--force', wt);
  } finally { g.cleanup(); }
}

// BR-12: a packet made with --short gets the same J line at --complete and at the gate
{
  const fx = makePrProject();
  try {
    gitc(fx.root, 'checkout', '-q', '-b', 'fix/quick');
    writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void exportInvoices() { /* fixed */ }\n');
    commitAll(fx.root, withRefs('fix', 'upcozm-short01'));
    const epic = readFileSync(join(shippedTemplatesDir(), 'short', 'EPIC.md'), 'utf-8');
    writeBead(fx.kgDir, 'upcozm-short01', 'Export crash', epic.slice(epic.indexOf('\n') + 1), 1);
    assert(fx.kg(['change', 'new', 'quick', '--bead', 'upcozm-short01', '--short']).status === 0, 'BR-12: kg change new --short');
    const f = join(fx.kgDir, 'settings.json'); const st = JSON.parse(readFileSync(f, 'utf-8')); st.modules = { impact: 'on' }; writeFileSync(f, JSON.stringify(st, null, 2));
    const l = fx.kg(['change', 'lint', '--complete']);
    assert(/^J1 modules\.md M01: /m.test(l.out), 'BR-12: a --short packet gets J1 at --complete', l.out);
    const gt = fx.kg(['change', 'gate']);
    assert(/^J1 modules\.md M01: /m.test(gt.out), 'BR-12: a --short packet gets J1 at the gate', gt.out);
  } finally { fx.cleanup(); }
}

// R-13: the switch is locked to the shared file
{
  const g = await prep();
  try {
    writeFileSync(userFile(g), JSON.stringify({ modules: { impact: 'off' } }));
    let r = await lintOf(g);
    assert(jIds(r) === 'J1 M01' && r.info.some(l => l.startsWith('F2 ') && l.includes('modules.impact') && l.includes('knowledge.json')), 'R-13: off in the user file is ignored, F2 names the key and the user file', r.info.join('\n'));
    writeFileSync(userFile(g), '{}');
    mkdirSync(join(g.root, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(g.root, '.knowledge-graph', 'settings.local.json'), JSON.stringify({ modules: { impact: 'off' } }));
    r = await lintOf(g);
    assert(jIds(r) === 'J1 M01' && r.info.some(l => l.startsWith('F2 ') && l.includes('modules.impact') && l.includes('settings.local.json')), 'R-13: off in the local file is ignored, F2 names the local file', r.info.join('\n'));
    rmSync(join(g.root, '.knowledge-graph', 'settings.local.json'));
    r = await lintOf(g, true, { KG_SETTINGS: JSON.stringify({ modules: { impact: 'off' } }) });
    assert(jIds(r) === 'J1 M01' && r.info.some(l => l.startsWith('F2 ') && l.includes('modules.impact') && l.includes('KG_SETTINGS')), 'R-13: off in KG_SETTINGS is ignored, F2 names KG_SETTINGS', r.info.join('\n'));
    setShared(g, null);
    writeFileSync(userFile(g), JSON.stringify({ modules: { impact: 'on' } }));
    assert(jOf(await lintOf(g)).length === 0, 'R-13: on in the user file does not turn the rule on');
  } finally { g.cleanup(); }
}

// E-1 and E-2: a merged change, no diff hash
{
  const g = await prep();
  try {
    const head = gitc(g.root, 'rev-parse', 'HEAD');
    editJson(g, 'packet.json', p => { p.handed_over = { ...p.handed_over, head, at: '2026-12-22T00:00:00Z', diff_hash: 'sha256:' + 'a'.repeat(64) }; });
    gitc(g.root, 'checkout', '-q', 'main');
    gitc(g.root, 'merge', '-q', '--ff-only', g.branch);
    gitc(g.root, 'push', '-q', 'origin', 'main');
    gitc(g.root, 'checkout', '-q', g.branch);
    const r = await lintOf(g);
    assert(jOf(r).length === 0 && r.info.includes('info: J rules skipped: the change is merged'), 'E-1: a merged change skips the J rules with one info line', r.info.join('\n'));
  } finally { g.cleanup(); }
  const h = await prep();
  try {
    editJson(h, 'packet.json', p => { p.target = 'no-such-branch'; });
    const r = await lintOf(h);
    assert(jOf(r).length === 0 && r.violations.some(v => v.rule === 'X0'), 'E-2: no diff hash, X0 is reported and the J rules are skipped', r.lines.join('\n'));
  } finally { h.cleanup(); }
}

// E-4, E-5: parser
{
  const p = parseImpact(table('| M01 Export | changed | docs |', '| M02 Tools | ? | |'));
  assert(p.rows.length === 2 && p.rows[0].verdict === 'changed' && p.rows[1].verdict === '?' && p.problems.length === 0, 'parseImpact reads the table rows');
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
