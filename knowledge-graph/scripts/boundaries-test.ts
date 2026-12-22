#!/usr/bin/env npx tsx
/**
 * Architecture gate 2 (boundaries), unit level: the depends_on reader, the import graph reader, freshness, module
 * dependencies, rules D1 to D7 and the baseline (Epic knowle-kj87o8r, R-1 to R-6). Temp folders only; no git.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { createHash } from 'crypto';
import { baselinePathOf, readDependsOn, readGraph, graphFreshness, runBoundaries, writeBaselines, shrinkBaselines, type GraphSetting, type Fault } from '../src/pr/boundaries.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const rules = (fs: Fault[]): string => fs.map(f => f.rule).sort().join(',');
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

// ---------- R-1: the depends_on reader ----------
{
  const known = new Set(['M01', 'M02', 'M03']);
  const ok = readDependsOn('id: M01\ndepends_on:\n  - {to: M02, transport: import}\n  - {transport: "rpc", to: "M03"}\noutputs: []\n', 'c.yaml', 'M01', known);
  assert(ok.faults.length === 0 && ok.items.length === 2, 'flow maps in any key order, quoted or not', JSON.stringify(ok));
  assert(ok.items[1].to === 'M03' && ok.items[1].transport === 'rpc' && ok.items[0].line === 3, 'items carry to, transport and line');
  assert(readDependsOn('depends_on: []\n', 'c.yaml', 'M01', known).items.length === 0, 'depends_on: [] is an empty list');
  const none = readDependsOn('id: M01\n', 'c.yaml', 'M01', known);
  assert(none.items.length === 0 && none.faults.length === 0, 'no key is an empty list (E-7)');
  const bad = readDependsOn([
    'depends_on:', '  - {to: M02}', '  - {to: M09, transport: import}', '  - {to: M01, transport: import}', '  - {to: M02, transport: http}',
    '  - {to: M03, transport: cli}', '  - {to: M03, transport: cli}', 'next: 1',
  ].join('\n'), 'c.yaml', 'M01', known);
  assert(bad.faults.length === 5 && bad.faults.every(f => f.rule === 'D6' && f.file === 'c.yaml' && typeof f.line === 'number'), 'D6 for malformed, unknown id, itself, other transport, repeated pair', JSON.stringify(bad.faults));
  assert(bad.faults.map(f => f.line).join() === '2,3,4,5,7', 'D6 names the line of each', bad.faults.map(f => f.line).join());
  assert(readDependsOn('depends_on:\n  - {to: M02, transport: import}\nnext:\n  - {to: M03, transport: import}\n', 'c.yaml', 'M01', known).items.length === 1, 'the list ends at the first line that is not an item');
}

// ---------- the baseline path derives from the docs folder (beside it, never inside) ----------
assert(baselinePathOf('docs/architect') === 'docs/architect-boundaries-baseline.json', 'baseline path: docs/architect');
assert(baselinePathOf('docs/design') === 'docs/design-boundaries-baseline.json', 'baseline path: a docs folder not named architect');
assert(baselinePathOf('a/b/docs/arch') === 'a/b/docs/arch-boundaries-baseline.json', 'baseline path: a nested docs folder');

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-boundaries-')));
function put(root: string, rel: string, text: string): void { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); }

interface Spec { src: Record<string, string>; imports: Record<string, string[]>; deps?: Record<string, string>; baseline?: string; extraFolder?: boolean }
let n = 0;
/** One project: docs/architect with M01 (src/a/**), M02 (src/b/**), M03 (src/c/**); `deps` is the depends_on text of each module. */
function project(spec: Spec): { root: string; setting: GraphSetting; files: string[] } {
  const root = join(tmp, `p${n++}`);
  const arch = 'docs/architect';
  put(root, `${arch}/arch-kit.yaml`, 'title: x\n');
  const owns: Record<string, string> = { M01: 'src/a/**', M02: 'src/b/**', M03: 'src/c/**' };
  for (const id of Object.keys(owns)) {
    put(root, `${arch}/${id}-m/module.yaml`, `id: ${id}\nname: "${id}"\nowns:\n  - "${owns[id]}"\n`);
    put(root, `${arch}/${id}-m/contract.yaml`, `id: ${id}\n${spec.deps?.[id] ?? ''}outputs: []\n`);
  }
  if (spec.baseline !== undefined) put(root, `${arch}-boundaries-baseline.json`, spec.baseline);
  const files: Record<string, { sha256: string; imports: string[] }> = {};
  for (const [p, t] of Object.entries(spec.src)) { put(root, p, t); files[p] = { sha256: sha(t), imports: spec.imports[p] ?? [] }; }
  put(root, '.knowledge-graph/cache/g.json', JSON.stringify({ version: 1, include: ['src/**/*.ts'], files }));
  return { root, setting: { path: '.knowledge-graph/cache/g.json', command: 'npm run arch:graph' }, files: Object.keys(spec.src) };
}
const SRC = { 'src/a/x.ts': 'a', 'src/b/y.ts': 'b', 'src/c/z.ts': 'c' };
const run = (p: ReturnType<typeof project>, extra: Partial<Parameters<typeof runBoundaries>[0]> = {}) =>
  runBoundaries({ root: p.root, folders: ['docs/architect'], setting: p.setting, candidates: p.files, baseText: () => null, ...extra });

try {
  // ---------- R-2: the graph reader ----------
  {
    const p = project({ src: SRC, imports: {} });
    const g = readGraph(p.root, p.setting);
    assert(g.graph !== null && g.faults.length === 0 && Object.keys(g.graph.files).length === 3, 'a valid version-1 graph is read');
    const miss = readGraph(p.root, { path: 'nope.json', command: 'npm run arch:graph' });
    assert(rules(miss.faults) === 'D3' && /nope\.json is missing: run npm run arch:graph/.test(miss.faults[0].reason), 'missing file: D3 names the command', miss.faults[0]?.reason);
    assert(/write nope\.json/.test(readGraph(p.root, { path: 'nope.json' }).faults[0].reason), 'missing file, no command: D3 names the path');
    const badOf = (text: string): string => { put(p.root, 'bad.json', text); return readGraph(p.root, { path: 'bad.json' }).faults.map(f => `${f.rule}:${f.reason}`).join('|'); };
    assert(/^D3:import graph bad\.json is unreadable: /.test(badOf('{nope')), 'invalid JSON is D3 unreadable', badOf('{nope'));
    const files = '"files": {}';
    assert(/unreadable/.test(badOf(`{"version": 2, "include": ["a"], ${files}}`)), 'another version is D3');
    assert(/unreadable/.test(badOf(`{"version": 1, ${files}}`)) && /unreadable/.test(badOf(`{"version": 1, "include": [], ${files}}`)), 'a missing or empty include is D3');
    assert(/unreadable/.test(badOf(`{"version": 1, "include": ["a"], "files": {"a": {"sha256": "xyz", "imports": []}}}`)), 'a bad sha256 is D3');
    assert(/unreadable/.test(badOf(`{"version": 1, "include": ["a"], "files": {"a": {"sha256": "${'a'.repeat(64)}", "imports": "b"}}}`)), 'a bad imports is D3');
    const esc = readGraph(p.root, { path: '../x.json' });
    assert(rules(esc.faults) === 'D3' && esc.graph === null, 'a graph path that escapes the project folder is D3 (E-1)', JSON.stringify(esc.faults));
  }

  // ---------- R-3: freshness ----------
  {
    const p = project({ src: SRC, imports: {} });
    const g = readGraph(p.root, p.setting).graph!;
    assert(graphFreshness(p.root, g, p.setting, p.files).length === 0, 'a fresh graph has no fault');
    put(p.root, 'src/a/x.ts', 'changed');
    const changed = graphFreshness(p.root, g, p.setting, p.files);
    assert(rules(changed) === 'D3' && /src\/a\/x\.ts/.test(changed[0].reason) && /run npm run arch:graph$/.test(changed[0].reason), 'a changed fingerprint is D3 and names the command', changed[0]?.reason);
    rmSync(join(p.root, 'src/b/y.ts'));
    assert(graphFreshness(p.root, g, p.setting, p.files).length === 2, 'a gone file is its own D3 line (one line per cause)');
    put(p.root, 'src/a/new.ts', 'n'); put(p.root, 'notes/readme.md', 'n');
    const unl = graphFreshness(p.root, g, p.setting, [...p.files, 'src/a/new.ts', 'notes/readme.md']);
    assert(unl.some(f => /src\/a\/new\.ts/.test(f.reason)) && !unl.some(f => /readme/.test(f.reason)), 'a file matching include but unlisted is D3; one outside include is not');
    const many = project({ src: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`src/a/f${i}.ts`, 'x'])), imports: {} });
    const mg = readGraph(many.root, many.setting).graph!;
    for (let i = 0; i < 8; i++) put(many.root, `src/a/f${i}.ts`, 'y');
    const cap = graphFreshness(many.root, mg, many.setting, many.files)[0].reason;
    assert(/8 files/.test(cap) && (cap.match(/src\/a\/f/g) ?? []).length === 5, 'at most 5 paths and a count', cap);
  }

  // ---------- R-4 and R-5: module dependencies, D1, D2 ----------
  {
    const p = project({ src: SRC, imports: { 'src/a/x.ts': ['src/b/y.ts'] } });
    const r = run(p);
    assert(rules(r.faults) === 'D1' && /M01 imports M02, not in the M01 depends_on list \(src\/a\/x\.ts -> src\/b\/y\.ts\)/.test(r.faults[0].reason), 'D1 names both modules and one file import', r.faults[0]?.reason);
    assert(r.faults[0].file.endsWith('M01-m/contract.yaml'), 'D1 points at the importing module contract');
    const allowed = project({ src: SRC, imports: { 'src/a/x.ts': ['src/b/y.ts'] }, deps: { M01: 'depends_on:\n  - {to: M02, transport: import}\n' } });
    assert(run(allowed).faults.length === 0, 'a declared import line allows the import');
    const reverse = project({ src: SRC, imports: { 'src/a/x.ts': ['src/b/y.ts'] }, deps: { M02: 'depends_on:\n  - {to: M01, transport: import}\n' } });
    assert(rules(run(reverse).faults) === 'D1,D2', 'a line of B for A does not allow A -> B (and B -> A has no import: D2)', rules(run(reverse).faults));
    const d2 = project({ src: SRC, imports: {}, deps: { M01: 'depends_on:\n  - {to: M02, transport: import}\n' } });
    const d2r = run(d2);
    assert(rules(d2r.faults) === 'D2' && /M01 depends_on M02 \(import\), no import in the code/.test(d2r.faults[0].reason) && d2r.faults[0].line === 3, 'D2 for an import line with no import', JSON.stringify(d2r.faults));
    const other = project({ src: SRC, imports: { 'src/a/x.ts': ['src/b/y.ts'] }, deps: { M01: 'depends_on:\n  - {to: M02, transport: rpc}\n' } });
    assert(rules(run(other).faults) === 'D1', 'an rpc line gives no permission and is never D2');
    const inside = project({ src: { 'src/a/x.ts': 'a', 'src/a/y.ts': 'b' }, imports: { 'src/a/x.ts': ['src/a/y.ts'] } });
    assert(run(inside).faults.length === 0, 'an import inside one module is nothing');
    const two = project({ src: SRC, imports: { 'src/a/x.ts': ['src/b/y.ts'] } });
    put(two.root, 'docs/architect/M03-m/module.yaml', 'id: M03\nname: "M03"\nowns:\n  - "src/c/**"\n  - "src/b/**"\n');
    assert(run(two).faults.filter(f => f.rule === 'D1').length === 2, 'a file with two owners counts for each');
    const unowned = project({ src: { ...SRC, 'src/other/u.ts': 'u' }, imports: { 'src/a/x.ts': ['src/other/u.ts', 'package.json'] } });
    const ur = run(unowned);
    assert(ur.faults.length === 0 && ur.info.some(l => l === 'info: boundaries: 2 imports skipped: a file has no module (gate 1 reports it)'), 'an import to an unowned file is skipped and counted in one info line', ur.info.join('|'));
    const json = project({ src: SRC, imports: { 'src/a/x.ts': ['src/b/data.json'] } });
    put(json.root, 'src/b/data.json', '{}');
    assert(rules(run(json).faults) === 'D1', 'an import of a file outside `files` still counts when both are owned (E-2)');
    const esc = project({ src: SRC, imports: { 'src/a/x.ts': ['../outside/q.ts'] } });
    const er = run(esc);
    assert(er.faults.length === 0 && er.info.some(l => /1 imports skipped: a file has no module/.test(l)), 'an imports entry outside the project is skipped as unowned (E-1)');
  }

  // ---------- E-5: two docs folders, each judged on its own ----------
  {
    const p = project({ src: { ...SRC }, imports: { 'src/a/x.ts': ['src/b/y.ts'], 'src/c/z.ts': ['src/other/o.ts'] } });
    put(p.root, 'docs/second/arch-kit.yaml', 'title: y\n');
    put(p.root, 'docs/second/M03-s/module.yaml', 'id: M03\nname: "S"\nowns:\n  - "src/other/**"\n');
    put(p.root, 'docs/second/M03-s/contract.yaml', 'id: M03\ndepends_on:\n  - {to: M01, transport: import}\n');
    put(p.root, 'docs/second/M04-s/module.yaml', 'id: M04\nname: "S4"\nowns:\n  - "src/z/**"\n');
    put(p.root, 'src/other/o.ts', 'o');
    const r = runBoundaries({ root: p.root, folders: ['docs/architect', 'docs/second'], setting: p.setting, candidates: [], baseText: () => null });
    assert(r.info.some(l => l === 'info: boundaries: 1 imports skipped: the two files are in different docs folders'), 'an import across two docs folders is skipped and counted apart', r.info.join('|'));
    assert(r.faults.some(f => f.rule === 'D1' && /M01 imports M02/.test(f.reason)) && !r.faults.some(f => /M03 depends_on M01/.test(f.reason) && f.rule === 'D6'), 'the M03 line names the M03 of its own folder and the other folder is judged on its own');
  }

  // ---------- R-6: the baseline ----------
  {
    const line = (rule: string, from: string, to: string): string => `  {"rule": "${rule}", "from": "${from}", "to": "${to}", "reason": "x"}`;
    const file = (...ls: string[]): string => `{"version": 1, "accepted": [\n${ls.join(',\n')}\n]}\n`;
    const imp = { 'src/a/x.ts': ['src/b/y.ts'] };
    const acc = project({ src: SRC, imports: imp, baseline: file(line('D1', 'M01', 'M02')) });
    const ar = run(acc);
    assert(ar.faults.length === 0 && ar.info.some(l => /1 .*accepted by the baseline/.test(l)), 'a listed D1 is accepted and counted in one info line', ar.info.join('|'));
    const stale = project({ src: SRC, imports: {}, baseline: file(line('D1', 'M01', 'M02')) });
    const sr = run(stale);
    assert(rules(sr.faults) === 'D4' && /baseline line D1 M01 -> M02 no longer occurs: remove it \(kg change modules --check --shrink-baseline\)/.test(sr.faults[0].reason), 'a listed line that no longer occurs is D4', sr.faults[0]?.reason);
    const d5 = run(acc, { baseText: () => file() });
    assert(rules(d5.faults) === 'D5' && /baseline line D1 M01 -> M02 was added: declare it in M01's depends_on or remove the import/.test(d5.faults[0].reason), 'a line absent from the starting point file is D5 with the D1 advice', d5.faults[0]?.reason);
    const d5b = project({ src: SRC, imports: {}, deps: { M01: 'depends_on:\n  - {to: M02, transport: import}\n' }, baseline: file(line('D2', 'M01', 'M02')) });
    assert(run(d5b, { baseText: () => file() }).faults.some(f => f.rule === 'D5' && /baseline line D2 M01 -> M02 was added: remove the line from M01's depends_on or add the import/.test(f.reason)), 'D5 advice for a D2 line');
    assert(run(acc, { baseText: () => null }).faults.length === 0, 'no baseline file at the starting point: no D5 (adoption)');
    assert(run(acc, { baseText: () => file(line('D1', 'M01', 'M02')) }).faults.length === 0, 'a line already at the starting point is not D5');
    const bads: Array<[string, string]> = [
      ['not json', '{nope'], ['another version', '{"version": 2, "accepted": []}'],
      ['another rule', file(line('D3', 'M01', 'M02'))], ['a repeated line', file(line('D1', 'M01', 'M02'), line('D1', 'M01', 'M02'))],
      ['an unknown module', file(line('D1', 'M01', 'M09'))],
    ];
    for (const [name, text] of bads) {
      const bp = project({ src: SRC, imports: imp, baseline: text });
      const br = run(bp);
      assert(br.faults.some(f => f.rule === 'D7' && f.file.endsWith('boundaries-baseline.json')), `D7: ${name}`, rules(br.faults));
      if (name === 'a repeated line') assert(br.faults.some(f => f.rule === 'D7' && f.line === 3), 'D7 names the line of the repeat', JSON.stringify(br.faults.map(f => f.line)));
    }
    const badAccept = run(project({ src: SRC, imports: imp, baseline: file(line('D1', 'M01', 'M09')) }));
    assert(badAccept.faults.some(f => f.rule === 'D1'), 'a bad line accepts nothing');

    // write and shrink
    const w = project({ src: SRC, imports: imp });
    const wr = run(w);
    const wrote = writeBaselines(w.root, wr, '2026-12-22');
    const text = readFileSync(join(w.root, 'docs/architect-boundaries-baseline.json'), 'utf-8');
    assert(wrote.error === undefined && /"rule": "D1", "from": "M01", "to": "M02", "reason": "not in the docs at adoption 2026-12-22"/.test(text) && text.startsWith('{"version": 1, "accepted": [\n'), '--write-baseline writes the current D1 lines', text);
    assert(run(w).faults.length === 0, 'the written baseline accepts the current state');
    assert(writeBaselines(w.root, run(w), '2026-12-22').error === 'baseline exists: it may only shrink', 'write refuses when the file exists');
    put(w.root, 'docs/architect-boundaries-baseline.json', file(line('D1', 'M01', 'M02'), line('D1', 'M02', 'M03')));
    const before = run(w);
    assert(rules(before.faults) === 'D4', 'a fixed line is D4');
    const shr = shrinkBaselines(w.root, before);
    const after = readFileSync(join(w.root, 'docs/architect-boundaries-baseline.json'), 'utf-8');
    assert(shr.error === undefined && !after.includes('"from": "M02", "to": "M03"') && after.includes('"from": "M01", "to": "M02"'), '--shrink-baseline drops the D4 lines only', after);
    const broken = project({ src: SRC, imports: imp, baseline: '{nope' });
    assert(writeBaselines(broken.root, run(broken), 'd').error !== undefined && shrinkBaselines(broken.root, run(broken)).error !== undefined, 'both refuse while D7 stands');
    const stalegraph = project({ src: SRC, imports: imp });
    put(stalegraph.root, 'src/a/x.ts', 'changed');
    assert(writeBaselines(stalegraph.root, run(stalegraph), 'd').error !== undefined, 'both refuse while D3 stands');
    assert(!existsSync(join(stalegraph.root, 'docs/architect-boundaries-baseline.json')), 'nothing was written when refused');
  }

  // ---------- lint scoping: touched modules ----------
  {
    const p = project({ src: SRC, imports: { 'src/a/x.ts': ['src/b/y.ts'], 'src/c/z.ts': ['src/a/x.ts'] } });
    const all = run(p);
    assert(rules(all.faults) === 'D1,D1', 'check mode (no scope) judges every module');
    const m03 = run(p, { changed: ['src/c/z.ts'] });
    assert(m03.faults.length === 1 && /M03 imports M01/.test(m03.faults[0].reason), 'lint: only faults naming a touched module (owned path)', m03.faults.map(f => f.reason).join('|'));
    const none = run(p, { changed: ['README.md'] });
    assert(none.faults.length === 0, 'lint: an untouched change reports no D1');
    const contractOnly = run(p, { changed: ['docs/architect/M01-m/contract.yaml'] });
    assert(contractOnly.faults.some(f => /M01 imports M02/.test(f.reason)), 'lint: a changed contract.yaml touches its module');
    put(p.root, 'src/a/x.ts', 'stale');
    assert(run(p, { changed: ['README.md'] }).faults.some(f => f.rule === 'D3'), 'lint: D3 whatever the change touches');
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
